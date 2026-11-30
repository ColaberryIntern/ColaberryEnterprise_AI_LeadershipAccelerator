/**
 * Enterprise Client Portal EP1.1 against a REAL Postgres (the CI integration tier). The unit test checks
 * the text; this proves the DDL is valid, re-runnable, and that the switch upsert and unique keys hold.
 *
 *   DATABASE_URL=postgres://... npx jest -c jest.config.ts ensureClientPortalSchema.integration
 * Without DATABASE_URL it SKIPS, loudly. Never point it at production: it creates and drops client_*
 * tables and a scratch organizations row.
 */
export {};

const HAS_DB = Boolean(process.env.DATABASE_URL);
const describeIfDb = HAS_DB ? describe : describe.skip;
if (!HAS_DB) {
  // eslint-disable-next-line no-console
  console.warn('[ensureClientPortalSchema.integration] SKIPPED: no DATABASE_URL. See the header.');
}

jest.setTimeout(120_000);

describeIfDb('client portal schema against Postgres', () => {
  let sequelize: import('sequelize').Sequelize;
  let schema: typeof import('../ensureClientPortalSchema');
  let sw: typeof import('../../services/clientPortal/clientPortalSwitch');
  const ORG = '91111111-1111-4111-8111-111111111111';
  const count = async (sql: string) => Number(((await sequelize.query(sql))[0] as Array<{ n: string }>)[0].n);
  const drop = async () => {
    for (const t of [...schema.CLIENT_PORTAL_TABLES].reverse()) await sequelize.query(`DROP TABLE IF EXISTS ${t} CASCADE`);
    await sequelize.query(`DELETE FROM organizations WHERE id = '${ORG}'`);
  };

  beforeAll(async () => {
    ({ sequelize } = await import('../../config/database'));
    schema = await import('../ensureClientPortalSchema');
    sw = await import('../../services/clientPortal/clientPortalSwitch');
    // CI gives each suite an empty database: stub the three parents the DDL references (as
    // ensureCareerPrepSchema.integration does for enrollments). On a full schema these are no-ops.
    await sequelize.query('CREATE TABLE IF NOT EXISTS organizations (id UUID PRIMARY KEY, name TEXT)');
    await sequelize.query('CREATE TABLE IF NOT EXISTS enrollments (id UUID PRIMARY KEY)');
    await sequelize.query('CREATE TABLE IF NOT EXISTS admin_users (id UUID PRIMARY KEY)');
    await drop();
    await sequelize.query(`INSERT INTO organizations (id, name) VALUES ('${ORG}', 'EP1.1 scratch')`);
  });
  afterAll(async () => { await drop(); await sequelize.close(); });

  it('creates every table and runs twice without a failure', async () => {
    expect((await schema.ensureClientPortalSchema()).failed).toBe(0);
    expect((await schema.ensureClientPortalSchema()).failed).toBe(0);
    for (const t of schema.CLIENT_PORTAL_TABLES) expect(await count(`SELECT COUNT(*) n FROM information_schema.tables WHERE table_name = '${t}'`)).toBe(1);
  });

  it('a new row is internal unless staff say otherwise', async () => {
    await sequelize.query(`INSERT INTO client_milestones (org_id, title) VALUES ('${ORG}', 'Kickoff')`);
    expect(await count(`SELECT COUNT(*) n FROM client_milestones WHERE org_id = '${ORG}' AND client_visible = false`)).toBe(1);
  });

  it('the same client_key twice leaves one row', async () => {
    const ins = `INSERT INTO client_requests (org_id, title, client_key) VALUES ('${ORG}', 'Pay apps', 'k1') ON CONFLICT DO NOTHING`;
    await sequelize.query(ins);
    await sequelize.query(ins);
    expect(await count(`SELECT COUNT(*) n FROM client_requests WHERE org_id = '${ORG}' AND client_key = 'k1'`)).toBe(1);
  });

  it('switch: pressing it twice leaves one row in the requested state; off by default', async () => {
    expect(await count(`SELECT COUNT(*) n FROM client_portals WHERE org_id = '${ORG}'`)).toBe(0);
    await sw.setPortalEnabled(ORG, true);
    await sw.setPortalEnabled(ORG, true);
    expect(await count(`SELECT COUNT(*) n FROM client_portals WHERE org_id = '${ORG}' AND enabled = true`)).toBe(1);
    expect((await sw.setPortalEnabled(ORG, false)).enabled).toBe(false);
  });

  it('client_files: the store\'s ON CONFLICT target matches the dedupe index, and direction keeps sides apart (EP1.5)', async () => {
    const ins = (direction: string, visible: boolean) => sequelize.query(
      `INSERT INTO client_files (org_id, client_visible, request_id, direction, original_name, stored_name, mime, size_bytes, sha256)
       VALUES ('${ORG}', ${visible}, NULL, '${direction}', 'a.pdf', 'x-${direction}.pdf', 'application/pdf', 5, '${'a'.repeat(64)}')
       ON CONFLICT (org_id, direction, COALESCE(request_id, '00000000-0000-0000-0000-000000000000'::uuid), sha256) DO NOTHING RETURNING id`,
    ).then(([rows]) => (rows as unknown[]).length);
    expect(await ins('to_client', false)).toBe(1); // a hidden staff share
    expect(await ins('from_client', true)).toBe(1); // the same bytes from the client: its own row, not the hidden one
    expect(await ins('from_client', true)).toBe(0); // the client again: absorbed
    expect(await count(`SELECT COUNT(*) n FROM client_files WHERE org_id = '${ORG}'`)).toBe(2);
  });

  it('client_answers: the autosave upsert target holds one answer per question and keeps the latest (EP2.1)', async () => {
    const [[q]] = await sequelize.query(`INSERT INTO client_questionnaires (org_id, title, template) VALUES ('${ORG}', 'Discovery', 'standard') RETURNING id`) as [Array<{ id: string }>, unknown];
    const [[sec]] = await sequelize.query(`INSERT INTO client_question_sections (org_id, questionnaire_id, title, position) VALUES ('${ORG}', '${q.id}', 'Process', 0) RETURNING id`) as [Array<{ id: string }>, unknown];
    const save = (answer: string) => sequelize.query(
      `INSERT INTO client_answers (org_id, client_visible, section_id, question_id, answer) VALUES (:org, true, :sec, 'q1', :answer)
       ON CONFLICT (section_id, question_id) DO UPDATE SET answer = EXCLUDED.answer, updated_at = NOW()`,
      { replacements: { org: ORG, sec: sec.id, answer } },
    );
    await save('first');
    await save('second');
    expect(await count(`SELECT COUNT(*) n FROM client_answers WHERE section_id = '${sec.id}'`)).toBe(1);
    const [[row]] = await sequelize.query(`SELECT answer FROM client_answers WHERE section_id = '${sec.id}'`) as [Array<{ answer: string }>, unknown];
    expect(row.answer).toBe('second');
    await expect(sequelize.query(`INSERT INTO client_question_sections (org_id, questionnaire_id, title, position) VALUES ('${ORG}', '${q.id}', 'Dup', 0)`)).rejects.toThrow();
  });

  it('proposals: versions are unique per company, and a second acceptance of a version is absorbed (EP2.2)', async () => {
    const add = (version: number) => sequelize.query(
      `INSERT INTO client_proposals (org_id, version, title) VALUES (:org, :version, 'Pilot') RETURNING id`, { replacements: { org: ORG, version } },
    ) as Promise<[Array<{ id: string }>, unknown]>;
    const [[p]] = await add(1);
    await expect(add(1)).rejects.toThrow();
    const accept = () => sequelize.query(
      `INSERT INTO client_proposal_acceptances (org_id, client_visible, proposal_id, version, signer_name, signer_title)
       VALUES (:org, true, :pid, 1, 'Jordan Lee', 'COO') ON CONFLICT (proposal_id) DO NOTHING`, { replacements: { org: ORG, pid: p.id } },
    );
    await accept();
    await accept();
    expect(await count(`SELECT COUNT(*) n FROM client_proposal_acceptances WHERE proposal_id = '${p.id}'`)).toBe(1);
    // Staff-only notes have no visibility column at all.
    expect(await count(`SELECT COUNT(*) n FROM information_schema.columns WHERE table_name = 'client_proposal_notes' AND column_name = 'client_visible'`)).toBe(0);
  });

  it('decisions: the first answer stands; only yes or no; a time exactly when answered (EP2.4)', async () => {
    const [[d]] = await sequelize.query(`INSERT INTO client_decisions (org_id, client_visible, question) VALUES (:org, true, 'Round retainage?') RETURNING id`,
      { replacements: { org: ORG } }) as [Array<{ id: string }>, unknown];
    const answer = (a: string) => sequelize.query(
      `UPDATE client_decisions SET answer = :a, answered_at = NOW() WHERE id = :id AND answer IS NULL`, { replacements: { a, id: d.id } },
    ) as Promise<[unknown, { rowCount?: number }]>;
    await answer('yes');
    await answer('no');
    const [[row]] = await sequelize.query(`SELECT answer FROM client_decisions WHERE id = '${d.id}'`) as [Array<{ answer: string }>, unknown];
    expect(row.answer).toBe('yes');
    await expect(sequelize.query(`INSERT INTO client_decisions (org_id, question, answer, answered_at) VALUES ('${ORG}', 'x', 'maybe', NOW())`)).rejects.toThrow();
    await expect(sequelize.query(`INSERT INTO client_decisions (org_id, question, answer) VALUES ('${ORG}', 'x', 'yes')`)).rejects.toThrow();
  });

  it('issues: #numbers are unique per company, statuses and severities are closed lists (EP2.5)', async () => {
    const add = (n: number, status = 'new') => sequelize.query(
      `INSERT INTO client_issues (org_id, client_visible, number, title, status) VALUES (:org, true, :n, 'Priced one way', :status)`, { replacements: { org: ORG, n, status } },
    );
    await add(1);
    await expect(add(1)).rejects.toThrow();
    await expect(add(2, 'done')).rejects.toThrow();
    await expect(sequelize.query(`INSERT INTO client_issues (org_id, number, title, severity) VALUES ('${ORG}', 3, 'x', 'urgent')`)).rejects.toThrow();
  });

  it('issues end to end: a staff status change appears in the client list; an internal note is absent and moves nothing (EP2.5)', async () => {
    const staff = await import('../../services/clientPortal/staffIssues');
    const client = await import('../../services/clientPortal/clientIssues');
    await sequelize.query('CREATE TABLE IF NOT EXISTS org_members (id UUID PRIMARY KEY DEFAULT gen_random_uuid(), org_id UUID, enrollment_id UUID, email TEXT, role TEXT, invite_status TEXT, created_at TIMESTAMPTZ DEFAULT NOW())');
    await sequelize.query('ALTER TABLE organizations ADD COLUMN IF NOT EXISTS owner_enrollment_id UUID');
    const [[i]] = await sequelize.query(
      `INSERT INTO client_issues (org_id, client_visible, number, title, updated_at) VALUES (:org, true, 41, 'Totals off', NOW() - INTERVAL '1 day') RETURNING id`, { replacements: { org: ORG } },
    ) as [Array<{ id: string }>, unknown];
    const before = (await client.clientIssuesScreen(ORG, 'contributor')).issues.find((x) => x.id === i.id)!;
    const rowTime = async () => ((await sequelize.query(`SELECT updated_at FROM client_issues WHERE id = '${i.id}'`))[0] as Array<{ updated_at: Date }>)[0].updated_at.toISOString();
    await staff.setIssueStatus(ORG, i.id, 'fixed');
    const afterStatus = await rowTime(); // recorded BEFORE the internal note, so the check below can catch it moving
    await staff.addIssueNote(ORG, i.id, null, { body: 'INTERNAL root cause', clientVisible: false, clientKey: 'ep25-int-1' });
    const after = (await client.clientIssuesScreen(ORG, 'contributor')).issues.find((x) => x.id === i.id)!;
    expect(after.status).toBe('fixed');
    expect(after.notes).toEqual([]);
    expect(JSON.stringify(after)).not.toContain('INTERNAL');
    // The status change moved the time; the internal note added afterwards did not move it again.
    expect(after.updatedAt! > before.updatedAt!).toBe(true);
    expect(await rowTime()).toBe(afterStatus);
    expect(after.updatedAt).toBe(afterStatus);
  });

  it('billing: the database refuses a visible draft, negative money, paid without a date and a duplicate number (EP3.1)', async () => {
    const inv = (number: string, status: string, visible: boolean, cents: number, paidOn: string | null) => sequelize.query(
      `INSERT INTO client_invoices (org_id, client_visible, number, description, amount_cents, status, paid_on) VALUES (:org, :visible, :number, 'Signing', :cents, :status, :paidOn)`,
      { replacements: { org: ORG, visible, number, cents, status, paidOn } },
    );
    await inv('INV-1', 'paid', true, 1500000, '2026-11-30');
    await expect(inv('INV-1', 'sent', true, 1, null)).rejects.toThrow();          // number unique per company
    await expect(inv('INV-2', 'draft', true, 1, null)).rejects.toThrow();         // a draft can never be visible
    await expect(inv('INV-3', 'sent', true, -1, null)).rejects.toThrow();         // no negative money
    await expect(inv('INV-4', 'paid', true, 1, null)).rejects.toThrow();          // paid needs its date
    await expect(sequelize.query(`INSERT INTO client_contracts (org_id, client_visible, title, status) VALUES ('${ORG}', true, 'Pilot', 'draft')`)).rejects.toThrow();
    expect(await count(`SELECT COUNT(*) n FROM client_invoices WHERE org_id = '${ORG}'`)).toBe(1);
  });

  it('training: one invite per email (any case), sent always has a time, seats never negative (EP3.2)', async () => {
    const add = (email: string, status: string, sentAt: string | null) => sequelize.query(
      `INSERT INTO client_training_invites (org_id, client_visible, email, status, sent_at) VALUES (:org, true, :email, :status, :sentAt)`,
      { replacements: { org: ORG, email, status, sentAt } },
    );
    await add('dana@client.test', 'pending', null);
    await expect(add('DANA@client.test', 'pending', null)).rejects.toThrow();
    await expect(add('sam@client.test', 'sent', null)).rejects.toThrow();
    await expect(sequelize.query(`INSERT INTO client_training (org_id, seats) VALUES ('${ORG}', -1)`)).rejects.toThrow();
  });

  it('training seats: two invites at once for the last seat give exactly one sent and one pending; nobody counts twice (EP3.2)', async () => {
    const seats = await import('../../services/clientPortal/clientTrainingWrites');
    await sequelize.query('CREATE TABLE IF NOT EXISTS org_members (id UUID PRIMARY KEY DEFAULT gen_random_uuid(), org_id UUID, enrollment_id UUID, email TEXT, role TEXT, invite_status TEXT, created_at TIMESTAMPTZ DEFAULT NOW())');
    await sequelize.query(`DELETE FROM client_training_invites WHERE org_id = '${ORG}'`);
    await sequelize.query(`DELETE FROM org_members WHERE org_id = '${ORG}'`);
    await sequelize.query(`INSERT INTO client_training (org_id, client_visible, seats) VALUES ('${ORG}', true, 1) ON CONFLICT (org_id) DO UPDATE SET seats = 1`);
    const me = null as unknown as string; // requested_by is optional; the decision does not depend on it
    const both = await Promise.all([
      seats.decideSeat(ORG, me, 'race-a@client.test', 'race-a', 'viewer'),
      seats.decideSeat(ORG, me, 'race-b@client.test', 'race-b', 'viewer'),
    ]);
    expect(both.map((d) => d.status).sort()).toEqual(['pending', 'sent']);
    // Someone already on the roster whose invite was sent takes ONE seat, not two.
    await sequelize.query(`DELETE FROM client_training_invites WHERE org_id = '${ORG}'`);
    await sequelize.query(`UPDATE client_training SET seats = 2 WHERE org_id = '${ORG}'`);
    await sequelize.query(`INSERT INTO org_members (org_id, email, role, invite_status) VALUES ('${ORG}', 'joined@client.test', 'member', 'active')`);
    await sequelize.query(`INSERT INTO client_training_invites (org_id, client_visible, email, status, sent_at) VALUES ('${ORG}', true, 'joined@client.test', 'sent', NOW())`);
    expect((await seats.decideSeat(ORG, me, 'next@client.test', 'next', 'viewer')).status).toBe('sent');
    await sequelize.query(`DELETE FROM org_members WHERE org_id = '${ORG}'`);
  });

  it('approval past the count raises seats to cover everyone, counting a learner with a sent invite once; never lowers (EP3.3 follow-up)', async () => {
    const { raiseSeatsToCover } = await import('../../services/clientPortal/staffTraining');
    await sequelize.query('CREATE TABLE IF NOT EXISTS org_members (id UUID PRIMARY KEY DEFAULT gen_random_uuid(), org_id UUID, enrollment_id UUID, email TEXT, role TEXT, invite_status TEXT, created_at TIMESTAMPTZ DEFAULT NOW())');
    await sequelize.query(`DELETE FROM client_training_invites WHERE org_id = '${ORG}'`);
    await sequelize.query(`DELETE FROM org_members WHERE org_id = '${ORG}'`);
    await sequelize.query(`DELETE FROM client_training WHERE org_id = '${ORG}'`);
    await sequelize.query(`INSERT INTO org_members (org_id, email, role, invite_status) VALUES ('${ORG}', 'owner@client.test', 'owner', 'active'), ('${ORG}', 'Joined@client.test', 'member', 'active')`);
    await sequelize.query(`INSERT INTO client_training_invites (org_id, client_visible, email, status, sent_at) VALUES
      ('${ORG}', true, 'joined@client.test', 'sent', NOW()), ('${ORG}', true, 'outstanding@client.test', 'sent', NOW()), ('${ORG}', true, 'waiting@client.test', 'pending', NULL)`);
    // no seat row yet: created at 3 (two learners, one sent invite not yet learning; pending does not count)
    expect(await raiseSeatsToCover(ORG, 'inv')).toBe(3);
    await sequelize.query(`UPDATE client_training SET seats = 2 WHERE org_id = '${ORG}'`);
    expect(await raiseSeatsToCover(ORG, 'inv')).toBe(3); // raised from 2
    await sequelize.query(`UPDATE client_training SET seats = 10 WHERE org_id = '${ORG}'`);
    expect(await raiseSeatsToCover(ORG, 'inv')).toBe(10); // never lowered
    expect(await count(`SELECT COUNT(*) AS n FROM client_training WHERE org_id = '${ORG}' AND client_visible`)).toBe(1);
    await sequelize.query(`DELETE FROM client_training_invites WHERE org_id = '${ORG}'`);
    await sequelize.query(`DELETE FROM org_members WHERE org_id = '${ORG}'`);
  });

  it('rejects a status outside the closed list', async () => {
    await expect(sequelize.query(`INSERT INTO client_milestones (org_id, title, status) VALUES ('${ORG}', 'x', 'nope')`)).rejects.toThrow();
  });
});
