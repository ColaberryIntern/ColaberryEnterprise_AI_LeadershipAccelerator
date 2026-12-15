/**
 * Stop-guard R1 against a REAL Postgres (the CI integration tier): the approval
 * queue's conditional updates and the kill-switch sweep, under real row locks and
 * real concurrency, which mocks cannot reproduce.
 *
 *   DATABASE_URL=postgres://.../test_approval_ks npx jest -c jest.config.ts approvalKillSwitch.integration
 *
 * Without DATABASE_URL it SKIPS, loudly. It creates and drops `approval_requests`
 * and `system_settings`, so it refuses any database whose name does not start
 * with "test_" or that already has one of those tables. It never sends anything:
 * initiateDm and the Reese tripwire are mocked, and the kill switch it turns on
 * is a row in this throwaway database.
 */
// A module, not a script: otherwise HAS_DB/describeIfDb collide with other script-style suites' globals under tsc.
export {};

jest.mock('../../reese/reeseInitiateDmService', () => ({ initiateDm: jest.fn() }));
jest.mock('../../reese/reeseOutreachTripwire', () => ({ checkOutreachReplay: jest.fn() }));

const HAS_DB = Boolean(process.env.DATABASE_URL);
const describeIfDb = HAS_DB ? describe : describe.skip;
if (!HAS_DB) {
  // eslint-disable-next-line no-console
  console.warn('[approvalKillSwitch.integration] SKIPPED: no DATABASE_URL. See the header.');
}
jest.setTimeout(120_000);

describeIfDb('approval queue and the kill switch against Postgres (R1)', () => {
  const TABLES = ['approval_requests', 'system_settings'];
  const HOUR = 60 * 60 * 1000;
  let sequelize: import('sequelize').Sequelize;
  let R: typeof import('../approvalRequestResolutionService');
  let T: typeof import('../approvalRequestTimeoutJob');
  let initiateDm: jest.Mock;
  const q = (sql: string) => sequelize.query(sql, { logging: false });
  const rows = async (sql: string) => (await q(sql))[0] as Array<Record<string, unknown>>;
  const row = async (id: string) => (await rows(`SELECT status, decided_by, decision_channel, expires_at, replayed_at FROM approval_requests WHERE id = '${id}'`))[0];
  const setFlag = (on: boolean) => q(`UPDATE system_settings SET value = '${on}' WHERE key = 'system_kill_switch'`);

  /** Insert one approval row; returns its id. Only fixed test values are interpolated. */
  async function insert(opts: { reason?: string; expiresInMs?: number; action?: string } = {}): Promise<string> {
    const expires = new Date(Date.now() + (opts.expiresInMs ?? HOUR)).toISOString();
    const [[r]] = await sequelize.query(
      `INSERT INTO approval_requests (agent_name, action, verdict, reason_code, prepared_action, status, expires_at)
       VALUES ('Reese', :action, 'would_block', :reason, :prepared, 'pending', :expires) RETURNING id`,
      {
        logging: false,
        replacements: {
          action: opts.action ?? 'reese_autonomous_outreach',
          reason: opts.reason ?? 'requires_approval:high_risk_tier',
          prepared: JSON.stringify({ studentEnrollmentId: 'enrollment-1', content: 'Hi' }),
          expires,
        },
      },
    ) as [Array<{ id: string }>, unknown];
    return r.id;
  }

  beforeAll(async () => {
    ({ sequelize } = await import('../../../config/database'));
    const [{ db }] = await rows('SELECT current_database() AS db');
    if (!/^test_/.test(String(db))) throw new Error('Refusing to run: the database name must start with "test_".');
    const found = await rows(`SELECT t.table_name AS found FROM information_schema.tables t WHERE t.table_name IN ('${TABLES.join("','")}')`);
    if (found.length) throw new Error('Refusing to run: this database already has tables this test would drop. Use an empty one.');
    R = await import('../approvalRequestResolutionService');
    T = await import('../approvalRequestTimeoutJob');
    initiateDm = (await import('../../reese/reeseInitiateDmService')).initiateDm as unknown as jest.Mock;
    const tripwire = (await import('../../reese/reeseOutreachTripwire')).checkOutreachReplay as unknown as jest.Mock;
    tripwire.mockResolvedValue({ allowed: true });
  });

  beforeEach(async () => {
    initiateDm.mockReset();
    initiateDm.mockResolvedValue({ roomId: 'room-1', messageId: 'msg-1' });
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    await (await import('../../../models/SystemSetting')).default.sync({ force: true, logging: false });
    await q('DROP TABLE IF EXISTS approval_requests');
    // Production's column types and NOT NULLs (db/ensureApprovalRequestsSchema.ts), without the
    // foreign keys to tables this suite does not need.
    await q(`CREATE TABLE approval_requests (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(), ticket_id UUID, work_unit_id UUID, run_id UUID, event_id UUID,
      agent_name VARCHAR(100) NOT NULL, action VARCHAR(100) NOT NULL, risk_tier VARCHAR(10) NOT NULL DEFAULT 'R0',
      autonomy_level VARCHAR(20), verdict VARCHAR(30) NOT NULL, reason_code VARCHAR(100), prepared_action JSONB,
      approval_scope JSONB, status VARCHAR(20) NOT NULL DEFAULT 'shadow_logged', expires_at TIMESTAMPTZ,
      decided_by VARCHAR(255), decided_at TIMESTAMPTZ, decision_channel VARCHAR(30), replayed_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`);
    await q("INSERT INTO system_settings (id, key, value) VALUES (gen_random_uuid(), 'system_kill_switch', 'false')");
  });
  afterEach(() => jest.restoreAllMocks());
  afterAll(async () => { await sequelize.close(); });

  it('concurrent approve vs reject on one row: exactly one wins, and the send happens only if approve won', async () => {
    for (let i = 0; i < 5; i++) {
      initiateDm.mockClear();
      const id = await insert();
      const [a, r] = await Promise.all([R.approveApprovalRequest(id, 'admin-a'), R.rejectApprovalRequest(id, 'admin-b')]);
      const outcomes = [a.outcome, r.outcome].sort();
      expect([['approved', 'not_pending'], ['not_pending', 'rejected']]).toContainEqual(outcomes);
      const final = await row(id);
      expect(final.status).toBe(a.outcome === 'approved' ? 'approved' : 'rejected');
      expect(initiateDm).toHaveBeenCalledTimes(a.outcome === 'approved' ? 1 : 0);
    }
  });

  it('two concurrent approves: one approval, one send', async () => {
    const id = await insert();
    const results = await Promise.all([R.approveApprovalRequest(id, 'admin-a'), R.approveApprovalRequest(id, 'admin-b')]);
    expect(results.map((x) => x.outcome).sort()).toEqual(['approved', 'not_pending']);
    expect(initiateDm).toHaveBeenCalledTimes(1);
  });

  it('a flag-held row: the sweep racing an admin approve ends expired, never approved, never sent', async () => {
    const id = await insert({ reason: 'kill_switch_active' });
    const [approve] = await Promise.all([R.approveApprovalRequest(id, 'admin-a'), T.sweepExpiredApprovalRequests()]);
    expect(['held_by_kill_switch', 'not_pending']).toContain(approve.outcome);
    expect(await row(id)).toMatchObject({ status: 'expired', decided_by: 'system:kill_switch', decision_channel: 'kill_switch_expiry' });
    expect(initiateDm).not.toHaveBeenCalled();
  });

  it('the sweep extension during a stop racing a reject: the row stays rejected', async () => {
    await setFlag(true);
    const id = await insert({ expiresInMs: -HOUR });
    await Promise.all([T.sweepExpiredApprovalRequests(), R.rejectApprovalRequest(id, 'admin-b')]);
    expect((await row(id)).status).toBe('rejected');
  });

  it('X5 (R1, held): after the flag is turned off, the sweep approves and sends nothing the flag held', async () => {
    await setFlag(true);
    const held = await insert({ reason: 'kill_switch_active', expiresInMs: -HOUR });
    await setFlag(false);
    await T.sweepExpiredApprovalRequests();
    await T.sweepExpiredApprovalRequests(); // idempotent: a second tick changes nothing
    expect((await row(held)).status).toBe('expired');
    expect(initiateDm).not.toHaveBeenCalled();
  });

  it('X5 (R1, ordinary): a stop extends the window by 4 h and approves nothing; after the stop the row waits out the new window', async () => {
    await setFlag(true);
    const id = await insert({ expiresInMs: -HOUR });
    const before = Date.now();
    await T.sweepExpiredApprovalRequests();
    const extended = await row(id);
    expect(extended.status).toBe('pending');
    expect(new Date(extended.expires_at as string).getTime()).toBeGreaterThanOrEqual(before + 4 * HOUR - 1_000);

    await setFlag(false);
    await T.sweepExpiredApprovalRequests();
    expect((await row(id)).status).toBe('pending'); // the new window has not ended yet
    expect(initiateDm).not.toHaveBeenCalled();

    // Once the new window ends, the normal sweep decides it. This row is outbound contact
    // (reese_autonomous_outreach), so since board change request 970c63e6 (2026-12-13) it is
    // rejected as expired_not_reviewed and never sent; before that rule it was approved and sent.
    await q(`UPDATE approval_requests SET expires_at = NOW() - INTERVAL '1 minute' WHERE id = '${id}'`);
    await T.sweepExpiredApprovalRequests();
    const decided = await row(id);
    expect(decided.status).toBe('rejected');
    expect(decided.decision_channel).toBe('expired_not_reviewed');
    expect(initiateDm).not.toHaveBeenCalled();
  });

  it('a person cannot approve while the flag is on, and nothing is written', async () => {
    await setFlag(true);
    const id = await insert();
    expect((await R.approveApprovalRequest(id, 'admin-a')).outcome).toBe('blocked_by_kill_switch');
    expect((await row(id)).status).toBe('pending');
    expect(initiateDm).not.toHaveBeenCalled();
  });
});
