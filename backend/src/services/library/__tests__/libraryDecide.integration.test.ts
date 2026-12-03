/**
 * INTEGRATION TEST (LB2.5, CC-20261201-hn2n): deciding shares on a REAL Postgres, through the shared D8 setup
 * (db/__tests__/helpers/libraryPlatformSchema.ts), so the Library tables, the version trigger, the unique indexes and D1's
 * tables are the ones the real code creates. Requires DATABASE_URL; the CI integration tier gives this file its own empty
 * database. Never point it at a real database.
 *
 * What it proves:
 *   T6    two decisions at the same moment: one success, one 409 NotWaiting, one decision record (and the same key twice: one
 *         record, one replay)
 *   D1    for each of links 2 to 9, with no other link: A shares, and B (a Library approver) cannot approve, send back or reject
 *         it (OwnShare); with no link B can
 *   D1    a lead deleted after a clear result (link 3, enrollments, both growth tables): every decision is refused with
 *         IdentityUnclear from BOTH emails, nothing changes, and the alert has no email; the diagnosis script names the record;
 *         then the handoff's repair (libraryIdentityRepair.ts, LB4.5; read-only since Ali removed --apply on 2026-12-03): the
 *         diagnosis changes nothing (row counts and md5 of every table it reads) and gives the same output twice; the test
 *         itself then runs the proposed statements as Ali's approved repair, both sides become clear and the decision goes
 *         through, the diagnosis then proposes nothing, and a lead that exists is refused. A write planted inside the
 *         diagnosis's transaction is refused by Postgres (READ ONLY, 25006)
 *   C4    a share withdrawn while the decision waits; a decision holding the lock while a withdrawal waits; an update after
 *         another version went live (LiveVersionChanged, then approved against the new live version); the wrong hash
 *   C8    only an approved version, for the right audience, is read from Global; the sender and the Library approver see a
 *         waiting share and its note, nobody else
 *   other idempotency, NameTaken (C1), an error part way through rolls back, Kes is refused, and the real routes (sign-in,
 *         /queue with and without ?shares=1, the tracker, a decision)
 * Every test fails if any SQL error was recorded that it did not cause on purpose (D8).
 */
import { closeLibraryPlatformSchema, type PlatformSchema } from '../../../db/__tests__/helpers/libraryPlatformSchema';
import type { DecideInput } from '../libraryDecide';
import type { Seed } from './fixtures/peopleSeed';

const HAS_DB = Boolean(process.env.DATABASE_URL);
const describeIfDb = HAS_DB ? describe : describe.skip;
if (!HAS_DB) {
  // eslint-disable-next-line no-console
  console.warn('[libraryDecide.integration] SKIPPED: no DATABASE_URL. These prove decisions against a real Postgres; without one they are not evidence.');
}

jest.setTimeout(240_000);
let ps: PlatformSchema;
let db: import('sequelize').Sequelize;
let seed: Seed;
let fresh: (label: string) => string;
let D: typeof import('../libraryDecide');
let S: typeof import('../librarySubmit');
let R: typeof import('../libraryRead');
let Q: typeof import('../libraryQueue');
let B: typeof import('./fixtures/boardPlatformSeed');
let request: typeof import('supertest');
let board: import('./fixtures/boardPlatformSeed').BoardSeed;
let app: import('express').Express;
const alerts: string[] = [];
const ALL = ['employees', 'employees_and_interns'] as const;
const INTERN = ['employees_and_interns'] as const;

if (HAS_DB) {
  beforeAll(async () => {
    process.env.TOOL_GRANT_APPROVERS = 'approver@lib.test,kes@lib.test';
    process.env.BOARD_LIBRARY_APPROVERS = 'approver@lib.test';
    const { setupLibraryPlatformSchema } = await import('../../../db/__tests__/helpers/libraryPlatformSchema');
    ps = await setupLibraryPlatformSchema();
    db = ps.sequelize;
    const people = await import('./fixtures/peopleSeed');
    fresh = people.fresh;
    seed = await people.makeSeed(db);
    B = await import('./fixtures/boardPlatformSeed');
    board = await B.seedBoardPlatform(db);
    D = await import('../libraryDecide');
    S = await import('../librarySubmit');
    R = await import('../libraryRead');
    Q = await import('../libraryQueue');
    const express = (await import('express')).default;
    const { default: boardRouter } = await import('../../../routes/boardRoutes');
    app = express();
    app.use(express.json());
    app.use(boardRouter);
    request = (await import('supertest')).default;
    ps.assertNoSqlErrors();
  });
  beforeEach(() => { alerts.length = 0; });
  afterEach(() => { if (ps) ps.assertNoSqlErrors(); });
  afterAll(async () => { await closeLibraryPlatformSchema(); });
}

let k = 0;
const key = () => `key-${++k}-${Date.now() % 100000}`;
const pair = (label: string) => { const p = fresh(label); return { a: `${p}-a@decide.test`, b: `${p}-b@decide.test` }; };
const prompt = (label: string, text = label) => ({ type: 'prompt' as const, name: `Prompt ${label}`,
  fields: { description: 'Summarize the week', expectedOutput: 'A short list', example: 'Five bullets', whyYouUseIt: 'Saves time' },
  files: [{ path: 'prompt.md', text: `Summarize ${text} in five bullets.` }] });
type Shared = { versionId: string; itemId: string; sha256: string };
const share = (email: string, label = fresh('share'), itemId: string | null = null, text = label): Promise<Shared> =>
  S.submitLibraryShare({ email, audiences: [...ALL], idempotencyKey: key(), itemId, share: prompt(label, text) }, { db });
type Extra = { approvers?: string[]; key?: string; sha?: string; expected?: string | null; audience?: DecideInput['audience']; step?: (s: string) => Promise<void>;
  db?: import('sequelize').Sequelize };
const decide = (decider: string, s: Shared, decision: DecideInput['decision'], o: Extra = {}) => D.decideShare({
  decider: { email: decider, isApprover: true }, libraryApprovers: o.approvers ?? [decider], versionId: s.versionId, decision,
  decisionKey: o.key ?? key(), sha256: o.sha ?? s.sha256, expectedLiveVersionId: o.expected ?? null,
  audience: decision === 'approve' ? (o.audience ?? 'employees') : null, note: decision === 'approve' ? null : 'Please add an example',
}, { db: (o.db ?? db) as never, log: (l) => alerts.push(l), step: o.step as never });
const one = async <T extends object>(sql: string, replacements: Record<string, unknown> = {}) =>
  (await db.query<T>(sql, { replacements, type: (await import('sequelize')).QueryTypes.SELECT }))[0];
type State = { status: string; version_number: number | null; approved_audience: string | null; live_version_id: string | null; decisions: number };
const stateOf = async (s: Shared): Promise<State> => {
  const r = await one<State & { decisions: string }>(`SELECT v.status, v.version_number, v.approved_audience, i.live_version_id::text AS live_version_id,
      (SELECT count(*) FROM library_events e WHERE e.version_id = v.id AND e.kind IN ('approved', 'sent_back', 'rejected')) AS decisions
     FROM library_versions v JOIN library_items i ON i.id = v.item_id WHERE v.id = :id`, { id: s.versionId });
  return { ...r, decisions: Number(r.decisions) };
};
/** Row count and md5 of every table the repair diagnosis reads, to prove it wrote nothing. */
const REPAIR_TABLES = ['leads', 'enrollments', 'growth_journey_profiles', 'growth_journey_enrollments', 'platform_identity_links'] as const;
const snapshot = async () => {
  const out: Record<string, { rows: string; md5: string | null }> = {};
  for (const t of REPAIR_TABLES) out[t] = await one(`SELECT count(*)::text AS rows, md5(string_agg(x::text, '|' ORDER BY x::text)) AS md5 FROM ${t} x`);
  return out;
};
const WAITING: State = { status: 'submitted', version_number: null, approved_audience: null, live_version_id: null, decisions: 0 };
const EVERY = ['approve', 'send_back', 'reject'] as const;

describeIfDb('T6: two decisions at the same time', () => {
  it('approve and reject at once: one success, one 409 NotWaiting, one decision record', async () => {
    const s = await share(pair('race').a);
    const out = await Promise.allSettled([decide(B.APPROVER, s, 'approve'), decide(B.APPROVER, s, 'reject')]);
    expect(out.filter((o) => o.status === 'fulfilled')).toHaveLength(1);
    expect((out.find((o) => o.status === 'rejected') as PromiseRejectedResult).reason).toMatchObject({ errorClass: 'NotWaiting' });
    expect((await stateOf(s)).decisions).toBe(1);
  });
  it('two approvals with different keys at once: one live version, version 1, one record', async () => {
    const s = await share(pair('race2').a);
    const out = await Promise.allSettled([decide(B.APPROVER, s, 'approve'), decide(B.APPROVER, s, 'approve')]);
    expect(out.map((o) => o.status).sort()).toEqual(['fulfilled', 'rejected']);
    expect(await stateOf(s)).toEqual({ status: 'approved', version_number: 1, approved_audience: 'employees', live_version_id: s.versionId, decisions: 1 });
  });
  it('the same decision key twice at once: one record, and the other gets the first result (idempotency)', async () => {
    const s = await share(pair('race3').a);
    const k1 = key();
    const [x, y] = await Promise.all([decide(B.APPROVER, s, 'approve', { key: k1 }), decide(B.APPROVER, s, 'approve', { key: k1 })]);
    expect([x.replayed, y.replayed].sort()).toEqual([false, true]);
    expect((await stateOf(s)).decisions).toBe(1);
  });
});

describeIfDb('D1: for each of links 2 to 9, A shares and B cannot decide it', () => {
  it.each(L_CASES())('%s', async (_name, build) => {
    const { a, b } = pair(_name);
    await build(seed, a, b);
    const s = await share(a);
    for (const d of EVERY) await expect(decide(b, s, d)).rejects.toMatchObject({ errorClass: 'OwnShare' });
    expect(await stateOf(s)).toEqual(WAITING);
  });
  it('control: with no link, B approves A\'s share', async () => {
    const { a, b } = pair('nolink');
    await seed.enrollment(a); await seed.enrollment(b);
    const s = await share(a);
    await expect(decide(b, s, 'approve')).resolves.toMatchObject({ status: 'approved', versionNumber: 1 });
  });
});
// The link list is loaded in beforeAll; describe.each needs it when the file is read, so it is required here directly.
function L_CASES(): Array<[string, import('./fixtures/linkCases').LinkCase[1]]> { return require('./fixtures/linkCases').LINK_CASES; }
function DELETED_CASES(): Array<[string, import('./fixtures/linkCases').LinkCase[1]]> { return require('./fixtures/linkCases').DELETED_LEAD_CASES; }

describeIfDb('D1: a lead deleted after a clear result refuses every decision, from both emails', () => {
  it.each(DELETED_CASES())('%s', async (_name, build) => {
    const { a, b } = pair(`deleted ${_name}`);
    await build(seed, a, b);
    const fromA = await share(a);
    const fromB = await share(b);
    await expect(decide(b, fromA, 'approve')).rejects.toMatchObject({ errorClass: 'OwnShare' }); // clear, and linked
    const lead = Number((await one<{ id: string }>('SELECT id::text AS id FROM leads WHERE lower(email) = :b', { b })).id);
    await seed.deleteLead(lead);
    for (const d of EVERY) {
      await expect(decide(b, fromA, d, { approvers: [a, b] })).rejects.toMatchObject({ errorClass: 'IdentityUnclear' }); // the submitter's side
      await expect(decide(a, fromB, d, { approvers: [a, b] })).rejects.toMatchObject({ errorClass: 'IdentityUnclear' }); // the decider's side
    }
    expect(await stateOf(fromA)).toEqual(WAITING);
    expect(await stateOf(fromB)).toEqual(WAITING);
    const sides = alerts.map((l) => JSON.parse(l)).filter((j) => j.event === 'library_decision_identity_unclear').map((j) => j.context.side);
    expect(new Set(sides)).toEqual(new Set(['submitter', 'decider']));
    expect(alerts.join('\n')).not.toMatch(/@/);
    const { diagnose } = await import('../../../scripts/libraryIdentityDiagnosis');
    const diag = await diagnose(db, { versionId: fromA.versionId, deciderEmail: b });
    expect(diag.lines).toEqual([expect.objectContaining({ side: 'submitter', clear: false, reason: 'missing_record', link: 'leads.by_id', recordKind: 'lead',
      recordId: String(lead) }), expect.objectContaining({ side: 'decider', clear: true, emails: 1 })]);
    expect(JSON.stringify(diag)).not.toMatch(/@/);
    // The handoff's repair (LB4.5): the read-only diagnosis proposes the statements and changes nothing; Ali approves them and
    // they run as a separate change, played here by the test itself.
    const { diagnoseMissingLead } = await import('../../../scripts/libraryIdentityRepair');
    const before = await stateOf(fromA);
    const tablesBefore = await snapshot();
    const plan = await diagnoseMissingLead(db, { leadId: lead });
    expect(plan).toMatchObject({ leadId: lead, refused: null });
    expect(Object.values(plan.references).reduce((x, y) => x + y, 0)).toBe(1); // this case's one dangling reference
    expect(plan.proposedStatements).toHaveLength(1);
    expect(plan.proposedStatements[0]).toMatchObject({ references: 1, params: { id: lead, text: String(lead) } });
    expect(plan.proposedStatements[0].statement).toContain(String(lead));
    expect(await diagnoseMissingLead(db, { leadId: lead })).toEqual(plan); // idempotent
    expect(await snapshot()).toEqual(tablesBefore); // the diagnosis wrote nothing
    expect((await diagnose(db, { versionId: fromA.versionId })).lines[0]).toMatchObject({ clear: false, recordId: String(lead) });
    for (const p of plan.proposedStatements) await db.query(p.sql, { replacements: { ...p.params } }); // Ali's approved repair
    expect((await diagnose(db, { versionId: fromA.versionId, deciderEmail: b })).lines.map((l) => l.clear)).toEqual([true, true]);
    expect(await stateOf(fromA)).toEqual(before); // the repair touches no Library row
    await expect(decide(b, fromA, 'send_back', { approvers: [a, b] })).resolves.toMatchObject({ status: 'sent_back' }); // the link is gone
    const again = await diagnoseMissingLead(db, { leadId: lead });
    expect(Object.values(again.references).every((n) => n === 0)).toBe(true);
    expect(again.proposedStatements).toEqual([]);
    const kept = Number((await one<{ id: string }>('SELECT id::text AS id FROM leads ORDER BY id LIMIT 1', {})).id); // a lead that exists
    expect(await diagnoseMissingLead(db, { leadId: kept })).toMatchObject({ refused: 'lead_exists', proposedStatements: [] });
  });
  it('the diagnosis runs READ ONLY: a write planted inside its transaction is refused by Postgres, and nothing changes', async () => {
    const { diagnoseMissingLead } = await import('../../../scripts/libraryIdentityRepair');
    const tablesBefore = await snapshot();
    const planting = Object.create(db) as import('sequelize').Sequelize;
    planting.transaction = db.transaction.bind(db) as never;
    planting.query = (async (sql: string, o: { transaction?: unknown }) => {
      const out = await db.query(sql, o as never);
      if (/FROM enrollments WHERE lead_id/.test(sql)) await db.query('UPDATE enrollments SET lead_id = NULL WHERE lead_id = -1', { transaction: o.transaction } as never);
      return out;
    }) as never;
    await expect(diagnoseMissingLead(planting, { leadId: 999999999 })).rejects.toMatchObject({ parent: expect.objectContaining({ code: '25006' }) });
    expect(ps.takeSqlErrors().map((e) => e.code)).toEqual(['25006']); // caused on purpose
    expect(await snapshot()).toEqual(tablesBefore);
  });
  it('a submitter with no links is clear, so the share can still be decided', async () => {
    const s = await share(pair('alone').a);
    await expect(decide(B.APPROVER, s, 'send_back')).resolves.toMatchObject({ status: 'sent_back' });
  });
});

describeIfDb('D1: submitters known only through a government project or an agent domain can still be decided', () => {
  /** The agent-domain org the board's domain reader looks in (agentDomainProvisionedReader.AGENT_DOMAIN_ORG_ID, as the D8 seed uses). */
  const AGENT_DOMAIN_ORG_ID = 'acdfa378-3613-4e6f-850f-1bbfb9d3e789';
  /** A platform identity and an active delivery_project_members row on the seed's pursuit: nothing else. */
  async function govOnly(email: string): Promise<void> {
    const identity = await seed.identity(email);
    const { default: DeliveryProjectMember } = await import('../../../models/DeliveryProjectMember');
    await DeliveryProjectMember.create({ delivery_project_id: board.deliveryProjectId, platform_identity_id: identity, delivery_role: 'builder',
      status: 'active', granted_at: new Date() } as never, { hooks: false });
  }
  /** An org_members row (email only) in the agent-domain org that an agent domain names as its manager: nothing else. */
  async function domainOnly(email: string): Promise<void> {
    const member = await seed.member(AGENT_DOMAIN_ORG_ID, email, {});
    const owner = await seed.enrollment(`owner.${email}`); // the domain's project belongs to someone else, unlinked to this email
    const base = await one<{ program_id: string; tenant_id: string }>("SELECT program_id::text AS program_id, tenant_id::text AS tenant_id FROM projects WHERE name = 'platform build'");
    const { default: Project } = await import('../../../models/Project');
    const project = await Project.create({ enrollment_id: owner, program_id: base.program_id, tenant_id: base.tenant_id, name: `sales build ${email}` } as never,
      { hooks: false }) as unknown as { id: string };
    await db.query(`INSERT INTO agent_domain_projects (id, tenant_id, student_project_id, domain_key, provisioned_by, manager_identity_id)
                    VALUES (gen_random_uuid(), :tenant, :project, 'sales', 'test', :member)`, { replacements: { tenant: base.tenant_id, project: project.id, member } });
  }
  it.each([['a government member (platform identity + delivery project member)', 'gov'], ['an agent-domain manager', 'domain']])(
    '%s: the board knows them, their group is clear, and the Library approver can approve, send back and reject their shares', async (_n, kind) => {
      const email = `${fresh(kind)}@decide.test`;
      if (kind === 'gov') await govOnly(email); else await domainOnly(email);
      const { resolveBoardIdentity } = await import('../../board/boardIdentity');
      const who = await resolveBoardIdentity(email);
      expect(who).toMatchObject({ known: true, isApprover: false, sections: [] });
      if (kind === 'gov') expect(who).toMatchObject({ govMember: true, govProjects: [board.deliveryProjectId], agentDomains: [] });
      else expect(who).toMatchObject({ govMember: false, agentDomains: ['sales'] });
      const { createLinkedPeople } = await import('../libraryPeople');
      const { sequelizePeopleQuery } = await import('../libraryAccessService');
      expect(await createLinkedPeople(sequelizePeopleQuery(db))(email)).toMatchObject({ clear: true, emails: [email] });
      const expected = { approve: 'approved', send_back: 'sent_back', reject: 'rejected' } as const;
      for (const d of EVERY) {
        const s = await share(email);
        await expect(decide(B.APPROVER, s, d)).resolves.toMatchObject({ status: expected[d], replayed: false });
        expect((await stateOf(s)).decisions).toBe(1);
      }
    });
});

describeIfDb('C4: withdrawals, other versions going live, and the hash', () => {
  it('a share withdrawn while the decision waits for the version: NotWaiting, one withdrawn event, no decision', async () => {
    const { a } = pair('withdraw');
    const s = await share(a);
    const err = await decide(B.APPROVER, s, 'approve', { step: async (at) => { if (at === 'item_locked') await R.withdrawShare(a, s.versionId, { db }); } }).catch((e) => e);
    expect(err).toMatchObject({ errorClass: 'NotWaiting' });
    expect(await stateOf(s)).toEqual({ ...WAITING, status: 'withdrawn' });
  });
  it('a withdrawal that waits while the decision holds the version: the decision wins, the withdrawal is NotWaiting', async () => {
    const { a } = pair('withdraw2');
    const s = await share(a);
    let withdrawal: Promise<unknown> = Promise.resolve();
    await decide(B.APPROVER, s, 'reject', { step: async (at) => { if (at === 'version_locked') withdrawal = R.withdrawShare(a, s.versionId, { db }).catch((e) => e); } });
    expect(await withdrawal).toMatchObject({ errorClass: 'NotWaiting' });
    expect((await stateOf(s)).status).toBe('rejected');
  });
  it('an update after another version went live: refused, then approved against the new live version, with its audience', async () => {
    const p = pair('update');
    const label = fresh('upd');
    const v1 = await share(p.a, label);
    await decide(B.APPROVER, v1, 'approve', { audience: 'employees_and_interns' });
    // An update keeps its item's name (tool-standard G3); its text is what changes.
    const v2 = await share(p.b, label, v1.itemId, 'second text');
    const v3 = await share(`c.${p.b}`, label, v1.itemId, 'third text');
    const read = await Q.trackShare({ email: B.APPROVER, isApprover: true }, v2.versionId, { db, env: process.env });
    expect(read).toMatchObject({ update: true, expectedLiveVersionId: v1.versionId, audienceDefault: 'employees_and_interns' });
    await decide(B.APPROVER, v3, 'approve', { expected: v1.versionId, audience: 'employees' });
    await expect(decide(B.APPROVER, v2, 'approve', { expected: v1.versionId, audience: read.audienceDefault })).rejects.toMatchObject({ errorClass: 'LiveVersionChanged' });
    expect(await stateOf(v2)).toEqual({ ...WAITING, live_version_id: v3.versionId });
    const again = await Q.trackShare({ email: B.APPROVER, isApprover: true }, v2.versionId, { db, env: process.env });
    expect(again).toMatchObject({ expectedLiveVersionId: v3.versionId, audienceDefault: 'employees', live: expect.objectContaining({ versionNumber: 2 }) });
    await expect(decide(B.APPROVER, v2, 'approve', { expected: v3.versionId, audience: again.audienceDefault })).resolves.toMatchObject({ versionNumber: 3, liveVersionId: v2.versionId });
  });
  it('the wrong hash is ContentChanged and changes nothing', async () => {
    const s = await share(pair('hash').a);
    await expect(decide(B.APPROVER, s, 'approve', { sha: 'f'.repeat(64) })).rejects.toMatchObject({ errorClass: 'ContentChanged' });
    expect(await stateOf(s)).toEqual(WAITING);
  });
});

describeIfDb('C8 and C18: who sees a share and a version', () => {
  it('waiting: not in Global for anyone; the sender sees it, the Library approver tracks it, Kes cannot', async () => {
    const { a } = pair('visible');
    const s = await share(a);
    const names = async () => () => undefined;
    for (const aud of [ALL, INTERN]) {
      expect((await R.listGlobal({ email: B.APPROVER, audiences: [...aud] }, { type: 'prompt', page: 1 }, { db, names })).items.map((i) => i.id)).not.toContain(s.itemId);
      await expect(R.readItem({ audiences: [...aud] }, s.itemId, { db, names })).rejects.toMatchObject({ name: 'LibraryNotFound' });
    }
    expect((await R.myShares(a, { db })).map((m) => m.id)).toEqual([s.versionId]);
    expect((await Q.trackShare({ email: B.APPROVER, isApprover: true }, s.versionId, { db, env: process.env })).id).toBe(s.versionId);
    await expect(Q.trackShare({ email: B.KES, isApprover: true }, s.versionId, { db, env: process.env })).rejects.toMatchObject({ name: 'LibraryNotFound' });
    expect(await Q.libraryQueueItems({ email: B.KES, isApprover: true }, { db, env: process.env })).toEqual([]);
    await expect(decide(B.KES, s, 'approve', { approvers: [B.APPROVER] })).rejects.toMatchObject({ errorClass: 'NotAllowed' });
  });
  it('approved for employees: an employee reads it from Global, an intern does not; employees and interns: both do', async () => {
    const names = async () => () => undefined;
    const staff = await share(pair('staffonly').a);
    await decide(B.APPROVER, staff, 'approve', { audience: 'employees' });
    expect((await R.readItem({ audiences: [...ALL] }, staff.itemId, { db, names })).versionId).toBe(staff.versionId);
    await expect(R.readItem({ audiences: [...INTERN] }, staff.itemId, { db, names })).rejects.toMatchObject({ name: 'LibraryNotFound' });
    const open = await share(pair('foreveryone').a);
    await decide(B.APPROVER, open, 'approve', { audience: 'employees_and_interns' });
    expect((await R.readItem({ audiences: [...INTERN] }, open.itemId, { db, names })).versionId).toBe(open.versionId);
  });
  it('the queue lists waiting shares only: approved, sent back, rejected, withdrawn and pulled ones never appear', async () => {
    const p = pair('queueonly');
    const waiting = await share(p.a);
    const approved = await share(p.a);
    const sentBack = await share(p.a);
    const rejected = await share(p.a);
    const withdrawn = await share(p.b);
    const pulled = await share(p.b);
    await decide(B.APPROVER, approved, 'approve');
    await decide(B.APPROVER, sentBack, 'send_back');
    await decide(B.APPROVER, rejected, 'reject');
    await R.withdrawShare(p.b, withdrawn.versionId, { db });
    await decide(B.APPROVER, pulled, 'approve');
    await db.query("UPDATE library_versions SET status = 'pulled', pulled_at = NOW() WHERE id = :id", { replacements: { id: pulled.versionId } });
    const ids = (await Q.libraryQueueItems({ email: B.APPROVER, isApprover: true }, { db, env: process.env })).map((i) => i.id);
    expect(ids).toContain(waiting.versionId);
    for (const gone of [approved, sentBack, rejected, withdrawn, pulled]) expect(ids).not.toContain(gone.versionId);
    const statuses = await db.query<{ status: string }>('SELECT status FROM library_versions WHERE id IN (:ids)',
      { replacements: { ids: ids.slice() }, type: (await import('sequelize')).QueryTypes.SELECT });
    expect(new Set(statuses.map((s) => s.status))).toEqual(new Set(['submitted']));
  });
  it('a sent-back note reaches the sender and the Library approver only', async () => {
    const { a } = pair('note');
    const s = await share(a);
    await decide(B.APPROVER, s, 'send_back');
    expect((await R.myShares(a, { db }))[0]).toMatchObject({ status: 'sent_back', reason: 'Please add an example' });
    expect((await Q.trackShare({ email: B.APPROVER, isApprover: true }, s.versionId, { db, env: process.env })).note).toBe('Please add an example');
    expect(await R.myShares(B.KES, { db })).toEqual([]);
  });
});

describeIfDb('idempotency, names and errors', () => {
  it('repeating a decision never makes a second version live or adds a second record', async () => {
    const s = await share(pair('again').a);
    const k1 = key();
    const first = await decide(B.APPROVER, s, 'approve', { key: k1 });
    expect(await decide(B.APPROVER, s, 'approve', { key: k1 })).toEqual({ ...first, replayed: true });
    await expect(decide(B.APPROVER, s, 'approve')).rejects.toMatchObject({ errorClass: 'NotWaiting' });
    expect(await stateOf(s)).toEqual({ status: 'approved', version_number: 1, approved_audience: 'employees', live_version_id: s.versionId, decisions: 1 });
  });
  it('a name another item already lists is NameTaken, and nothing changes (C1)', async () => {
    const label = fresh('samename');
    const first = await share(pair('n1').a, label);
    const second = await share(pair('n2').a, label);
    await decide(B.APPROVER, first, 'approve');
    await expect(decide(B.APPROVER, second, 'approve')).rejects.toMatchObject({ errorClass: 'NameTaken' });
    expect(await stateOf(second)).toEqual(WAITING);
  });
  it('an error part way through the writes rolls the whole decision back', async () => {
    const s = await share(pair('rollback').a);
    const failing = Object.create(db) as import('sequelize').Sequelize;
    failing.query = (async (sql: string, o: object) => { if (sql === D.SQL.event) throw Object.assign(new Error('injected'), { name: 'InjectedFailure' }); return db.query(sql, o as never); }) as never;
    failing.transaction = db.transaction.bind(db) as never;
    await expect(decide(B.APPROVER, s, 'approve', { db: failing })).rejects.toMatchObject({ name: 'InjectedFailure' });
    expect(await stateOf(s)).toEqual(WAITING);
  });
});

describeIfDb('the real routes', () => {
  async function signIn(email: string): Promise<string> {
    const { startSignIn } = await import('../../board/boardSessionService');
    const { resolveBoardIdentity } = await import('../../board/boardIdentity');
    const state = fresh('state').replace(/[^0-9a-f]/g, '').padEnd(32, '0').slice(0, 32);
    let code = '';
    expect(await startSignIn(email, state, async (e) => (await resolveBoardIdentity(e)).known, async (_e, c) => { code = c; return true; })).toBe('sent');
    const res = await request(app).post('/api/board/session/verify').send({ email, code, state });
    return String(res.body.token);
  }
  it('the Library approver: the queue without and with ?shares=1, the tracker, and a decision; Kes: none of it', async () => {
    const s = await share(pair('routes').a);
    const ali = { Authorization: `Bearer ${await signIn(B.APPROVER)}` };
    const plain = await request(app).get('/api/board/queue').set(ali);
    const withShares = await request(app).get('/api/board/queue?shares=1').set(ali);
    expect([plain.status, withShares.status]).toEqual([200, 200]);
    expect(plain.body.items.some((i: { kind: string }) => i.kind === 'library')).toBe(false);
    expect(withShares.body.items).toEqual(expect.arrayContaining([expect.objectContaining({ kind: 'library', id: s.versionId })]));
    expect({ ...withShares.body, items: withShares.body.items.filter((i: { kind: string }) => i.kind !== 'library') }).toEqual(plain.body);
    const t = await request(app).get(`/api/board/track/library/${s.versionId}`).set(ali);
    expect(t.status).toBe(200);
    const d = await request(app).post(`/api/board/library/shares/${s.versionId}/decide`).set(ali)
      .send({ decision: 'approve', decisionKey: key(), sha256: t.body.sha256, expectedLiveVersionId: t.body.expectedLiveVersionId, audience: t.body.audienceDefault });
    expect([d.status, d.body.status]).toEqual([200, 'approved']);
    const kes = { Authorization: `Bearer ${await signIn(B.KES)}` };
    const s2 = await share(pair('routes2').a);
    expect((await request(app).get('/api/board/queue?shares=1').set(kes)).body.items.some((i: { kind: string }) => i.kind === 'library')).toBe(false);
    const hidden = await request(app).get(`/api/board/track/library/${s2.versionId}`).set(kes);
    const missing = await request(app).get('/api/board/track/library/00000000-0000-4000-8000-000000000000').set(ali);
    expect([hidden.status, hidden.body.error, hidden.body.error_class]).toEqual([404, missing.body.error, missing.body.error_class]);
    const no = await request(app).post(`/api/board/library/shares/${s2.versionId}/decide`).set(kes)
      .send({ decision: 'approve', decisionKey: key(), sha256: s2.sha256, expectedLiveVersionId: null, audience: 'employees' });
    expect([no.status, no.body.error_class]).toEqual([409, 'NotAllowed']);
  });
});
