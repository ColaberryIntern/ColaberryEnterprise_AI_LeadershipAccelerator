/** agent_domain_tool_runs (CC-20261203-q7dn): who ran a domain agent's tool, a person or a machine. */
const mockQuery = jest.fn();
jest.mock('../../config/database', () => ({ sequelize: { query: (...a: unknown[]) => mockQuery(...a) } }));
jest.mock('../ensureAgentDomainProjectSchema', () => ({
  normalizeNameRows: (rows: unknown) => (rows as Array<Record<string, string>>).map((r) => String(Object.values(r)[0])),
}));

import {
  REQUIRED_CHECKS, REQUIRED_COLUMNS, REQUIRED_INDEXES, REQUIRED_TABLES, ROLLBACK_STATEMENTS,
  assertAgentDomainToolRunSchema, ensureAgentDomainToolRunSchema, ensureAgentDomainToolRunSchemaGuarded,
} from '../ensureAgentDomainToolRunSchema';

beforeEach(() => { jest.clearAllMocks(); });
const rows = (xs: ReadonlyArray<string>) => xs.map((x) => ({ v: x }));

/** A driver that answers the assert's four reads from what "exists". */
function present({ checks = REQUIRED_CHECKS }: { checks?: ReadonlyArray<string> } = {}) {
  mockQuery.mockImplementation(async (sql: string) => {
    if (/information_schema\.tables/.test(sql)) return rows(REQUIRED_TABLES);
    if (/information_schema\.columns/.test(sql)) return rows(REQUIRED_COLUMNS);
    if (/pg_indexes/.test(sql)) return rows(REQUIRED_INDEXES);
    if (/table_constraints/.test(sql)) return rows(checks);
    return [];
  });
}

describe('ensureAgentDomainToolRunSchema', () => {
  it('creates the table with the person/machine and whole-review CHECKs, idempotently', async () => {
    mockQuery.mockResolvedValue([]);
    await ensureAgentDomainToolRunSchema();
    const ddl = mockQuery.mock.calls.map((c) => String(c[0])).join('\n');
    expect(ddl).toMatch(/CREATE TABLE IF NOT EXISTS agent_domain_tool_runs/);
    expect(ddl).toMatch(/run_by_kind IN \('human', 'machine'\)/);
    expect(ddl).toMatch(/CREATE INDEX IF NOT EXISTS idx_adtr_agent_tool_created/);
    for (const c of REQUIRED_CHECKS) expect(ddl).toContain(c);
    expect(ROLLBACK_STATEMENTS).toEqual(['DROP TABLE IF EXISTS agent_domain_tool_runs', 'DROP TABLE IF EXISTS agent_domain_tool_run_batches']);
    // A batch is signed off once, only when complete, and only one runs at a time.
    expect(ddl).toMatch(/CHECK \(review_verdict IS NULL OR status = 'complete'\)/);
    expect(ddl).toMatch(/UNIQUE INDEX IF NOT EXISTS uq_adtrb_one_running[^`]*WHERE status = 'running'/);
    expect(ddl.indexOf('CREATE TABLE IF NOT EXISTS agent_domain_tool_run_batches')).toBeLessThan(ddl.indexOf('ADD COLUMN IF NOT EXISTS batch_id'));
  });

  it('a failing statement is logged, not thrown', async () => {
    mockQuery.mockRejectedValue(new TypeError('boom'));
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    await expect(ensureAgentDomainToolRunSchema()).resolves.toBeUndefined();
    expect(warn.mock.calls[0][0]).toContain('"error_class":"TypeError"');
    warn.mockRestore();
  });

  it('assert passes when everything exists, and names a missing CHECK', async () => {
    present();
    await expect(assertAgentDomainToolRunSchema()).resolves.toBeUndefined();
    present({ checks: REQUIRED_CHECKS.filter((c) => c !== 'chk_adtr_run_by_kind_is_known') });
    await expect(assertAgentDomainToolRunSchema()).rejects.toThrow('missing constraint chk_adtr_run_by_kind_is_known');
  });

  it('the guarded boot entry cannot reject: a broken database resolves { ok: false }', async () => {
    mockQuery.mockRejectedValue(new RangeError('down'));
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    await expect(ensureAgentDomainToolRunSchemaGuarded()).resolves.toEqual({ ok: false, error_class: 'RangeError' });
    warn.mockRestore();
    present();
    await expect(ensureAgentDomainToolRunSchemaGuarded()).resolves.toEqual({ ok: true });
  });
});
