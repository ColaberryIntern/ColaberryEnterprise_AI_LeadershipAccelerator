/**
 * INTEGRATION TEST (LB4.4, CC-20261201-hn2n): pulling a version on a REAL Postgres, through the shared D8 setup
 * (db/__tests__/helpers/libraryPlatformSchema.ts), so the Library tables, the version trigger (an approved audience never
 * changes), the unique indexes and D1's tables are the ones the real code creates. Requires DATABASE_URL; the CI
 * integration tier gives this file its own empty database. Never point it at a real database.
 *
 * Every table the pull's code path touches is created by that setup: library_items, library_versions, library_events
 * (the pull), library_grants and library_installs (status, replacement and "used by"), and D1's tables (the lookup).
 *
 * What it proves:
 *   happy    pull v2 and v1 is live again (C16 and D2 allow it), then an item with only one version: nothing is live
 *   D12.1    after a pull, list, read and download never return that version, even to a board that had it open
 *   C8       v1 is for employees only and v2 for employees and interns: after v2 is pulled, an intern cannot list, read or
 *            download v1, is not offered it as a replacement and sees no "used by" count for it; an employee can. This
 *            fails if the pull let v1 take v2's wider audience
 *   M0 Q3    two Library approvers pull at the same moment: one success, one 409 NotPullable, one record
 *   C16      a Library approver pulls their own version: allowed, recorded, nothing else goes live
 *   D2       a REAL SQL error inside the lookup (thrown, and caught by the lookup itself): the pull still succeeds in the
 *            same transaction and nothing else is live; a lost connection saves nothing; an unclear result; a linked
 *            submitter (D1 link 6, a real persons row); an older version the approver submitted
 *   D11      "used by" counts each person once across several devices, and goes down only when they remove it from all
 * Every test fails if any SQL error was recorded that it did not cause on purpose (D8).
 */
import { QueryTypes } from 'sequelize';
import { closeLibraryPlatformSchema, type PlatformSchema } from '../../../db/__tests__/helpers/libraryPlatformSchema';
import type { LinkedPeople } from '../libraryPeople';
import type { PullInput, PullOptions } from '../libraryPull';
import type { Seed } from './fixtures/peopleSeed';

const HAS_DB = Boolean(process.env.DATABASE_URL);
const describeIfDb = HAS_DB ? describe : describe.skip;
if (!HAS_DB) {
  // eslint-disable-next-line no-console
  console.warn('[libraryPull.integration] SKIPPED: no DATABASE_URL. These prove pulling against a real Postgres; without one they are not evidence.');
}

jest.setTimeout(240_000);
let ps: PlatformSchema;
let db: import('sequelize').Sequelize;
let seed: Seed;
let fresh: (label: string) => string;
let P: typeof import('../libraryPull');
let I: typeof import('../libraryInstalls');
let R: typeof import('../libraryRead');
let H: typeof import('../libraryHash');
const ALL = ['employees', 'employees_and_interns'] as const;
const INTERN = ['employees_and_interns'] as const;
const DEV = 'device-pull-integration-01', DEV2 = 'device-pull-integration-02';

if (HAS_DB) {
  beforeAll(async () => {
    const { setupLibraryPlatformSchema } = await import('../../../db/__tests__/helpers/libraryPlatformSchema');
    ps = await setupLibraryPlatformSchema();
    db = ps.sequelize;
    const people = await import('./fixtures/peopleSeed');
    fresh = people.fresh;
    seed = await people.makeSeed(db);
    P = await import('../libraryPull');
    I = await import('../libraryInstalls');
    R = await import('../libraryRead');
    H = await import('../libraryHash');
    ps.assertNoSqlErrors();
  });
  afterEach(() => { if (ps) ps.assertNoSqlErrors(); });
  afterAll(async () => { await closeLibraryPlatformSchema(); });
}

const email = (label: string) => `${fresh(label)}@pull.test`;
const one = async <T extends object>(sql: string, replacements: Record<string, unknown> = {}) =>
  (await db.query<T>(sql, { replacements, type: QueryTypes.SELECT }))[0];
let k = 0;
const key = () => `pull-${++k}-${Date.now() % 100000}`;
type V = { id: string; sha: string };

/** One item, with approved versions 1..n (each with its own submitter and audience); the last one is live. */
async function item(versions: Array<{ by: string; audience: 'employees' | 'employees_and_interns' }>): Promise<{ item: string; v: V[] }> {
  const name = `pull-${fresh('item')}`;
  const it = await one<{ id: string }>("INSERT INTO library_items (type, name, owner_email) VALUES ('skill', :name, :owner) RETURNING id::text AS id", { name, owner: versions[0].by });
  const v: V[] = [];
  for (const [i, x] of versions.entries()) {
    const envelope = H.buildEnvelope({ type: 'skill', name, fields: { description: 'd' }, files: [{ path: 'SKILL.md', text: `---\nname: ${name}\n---\nversion ${i + 1}\n` }] });
    const sha = H.sha256Hex(envelope);
    const row = await one<{ id: string }>(`INSERT INTO library_versions (item_id, envelope, sha256, check_result, submitter_email, idempotency_key, status, version_number, approved_audience, decided_at)
      VALUES (:item, :envelope, :sha, '{"blocked":false,"findings":[]}'::jsonb, :by, :key, 'approved', :n, :audience, NOW()) RETURNING id::text AS id`,
    { item: it.id, envelope, sha, by: x.by, key: key(), n: i + 1, audience: x.audience });
    v.push({ id: row.id, sha });
  }
  await db.query('UPDATE library_items SET live_version_id = :v WHERE id = :item', { replacements: { v: v[v.length - 1].id, item: it.id } });
  return { item: it.id, v };
}
const clear = (...emails: string[]): LinkedPeople => ({ clear: true, emails, records: { enrollment: [], admin: [], lead: [], identity: [], member: [], person: [], outside: [] } });
const pull = (approver: string, v: V, o: Partial<PullInput> = {}, opts: PullOptions = {}) => P.pullVersion({ puller: { email: approver, isApprover: true },
  libraryApprovers: [approver], versionId: v.id, pullKey: key(), sha256: v.sha, reason: 'It is wrong', ...o }, { db: db as never, ...opts });
type Row = { live: string | null; status: string; audience: string | null; pulls: number };
const stateOf = async (it: string, v: V): Promise<Row> => {
  const r = await one<Row & { pulls: string }>(`SELECT i.live_version_id::text AS live, v.status, v.approved_audience AS audience,
      (SELECT count(*) FROM library_events e WHERE e.version_id = v.id AND e.kind = 'pulled') AS pulls
     FROM library_versions v JOIN library_items i ON i.id = v.item_id WHERE v.id = :id AND i.id = :it`, { id: v.id, it });
  return { ...r, pulls: Number(r.pulls) };
};
// any: the readonly test tuples stand in for the session's audience list type.
const list = async (aud: readonly string[], it: string) => (await R.listGlobal({ email: 'viewer@pull.test', audiences: aud as any }, { type: null, page: 1 },
  { db, names: async () => () => undefined })).items.find((x) => x.id === it);
// any: as above.
const dl = (who: string, it: string, v: V, aud: readonly string[] = ALL, device = DEV) => I.downloadVersion({ email: who, audiences: aud as any, itemId: it, versionId: v.id, deviceId: device }, { db });
const report = (who: string, it: string, n: number, versionId: string | null, device = DEV) =>
  I.reportState({ email: who, itemId: it, deviceId: device, changes: [{ changeId: `dddddddd-0000-4000-8000-${String(++k).padStart(12, '0')}`, number: n, versionId }] }, { db });

describeIfDb('pulling on Postgres (LB4.4)', () => {
  it('happy: pull v2 and v1 is live again with its own audience; then an item with only one version leaves nothing live', async () => {
    const approver = email('ali');
    const { item: it, v } = await item([{ by: email('dana'), audience: 'employees' }, { by: email('sam'), audience: 'employees_and_interns' }]);
    const out = await pull(approver, v[1]);
    expect(out).toMatchObject({ status: 'pulled', liveVersionId: v[0].id, outcome: 'restored', replacement: { versionId: v[0].id, versionNumber: 1, audience: 'employees' } });
    expect(await stateOf(it, v[1])).toEqual({ live: v[0].id, status: 'pulled', audience: 'employees_and_interns', pulls: 1 });
    expect(await stateOf(it, v[0])).toMatchObject({ status: 'approved', audience: 'employees' });
    const reason = await one<{ decision_note: string; pulled_at: Date | null }>('SELECT decision_note, pulled_at FROM library_versions WHERE id = :id', { id: v[1].id });
    expect(reason.decision_note).toBe('It is wrong'); expect(reason.pulled_at).not.toBeNull();
    const single = await item([{ by: email('lee'), audience: 'employees' }]);
    expect(await pull(approver, single.v[0])).toMatchObject({ liveVersionId: null, outcome: 'no_earlier' });
    expect((await stateOf(single.item, single.v[0])).live).toBeNull();
    expect(await list(ALL, single.item)).toBeUndefined();
  });

  it('three approved versions: pulling v3 makes v2 live (the newest earlier one, not v1); pulling v2 then brings back v1', async () => {
    const approver = email('ali');
    const { item: it, v } = await item([{ by: email('ann'), audience: 'employees' }, { by: email('bo'), audience: 'employees' }, { by: email('cy'), audience: 'employees' }]);
    expect(await pull(approver, v[2])).toMatchObject({ status: 'pulled', liveVersionId: v[1].id, outcome: 'restored', replacement: { versionId: v[1].id, versionNumber: 2 } });
    expect([(await stateOf(it, v[2])).status, (await stateOf(it, v[1])).live, (await stateOf(it, v[0])).status]).toEqual(['pulled', v[1].id, 'approved']);
    expect(await pull(approver, v[1])).toMatchObject({ status: 'pulled', liveVersionId: v[0].id, outcome: 'restored', replacement: { versionId: v[0].id, versionNumber: 1 } });
    expect([(await stateOf(it, v[1])).status, (await stateOf(it, v[0])).live, (await stateOf(it, v[0])).status]).toEqual(['pulled', v[0].id, 'approved']);
  });

  it('D12.1: after a pull, list, read and download never return that version, even to a board that had it open', async () => {
    const approver = email('ali'), emma = email('emma');
    const { item: it, v } = await item([{ by: email('dana'), audience: 'employees' }, { by: email('sam'), audience: 'employees' }]);
    expect((await R.readItem({ audiences: [...ALL] }, it, { db, names: async () => () => undefined })).versionId).toBe(v[1].id); // open on a board
    await pull(approver, v[1]);
    await expect(dl(emma, it, v[1])).rejects.toMatchObject({ errorClass: 'LiveVersionChanged' }); // Add with the old version id
    expect((await R.readItem({ audiences: [...ALL] }, it, { db, names: async () => () => undefined })).versionId).toBe(v[0].id);
    expect((await list(ALL, it))?.versionId).toBe(v[0].id);
    expect(await one<{ n: string }>('SELECT count(*) AS n FROM library_grants WHERE person_email = :emma', { emma })).toEqual({ n: '0' });
  });

  it('C8: v1 employees only, v2 employees and interns; after v2 is pulled an intern cannot list, read, download, be offered or count v1', async () => {
    const approver = email('ali'), ivy = email('ivy'), emma = email('emma');
    const { item: it, v } = await item([{ by: email('dana'), audience: 'employees' }, { by: email('sam'), audience: 'employees_and_interns' }]);
    await dl(ivy, it, v[1], INTERN); await report(ivy, it, 1, v[1].id);
    await dl(emma, it, v[1]); await report(emma, it, 1, v[1].id);
    expect((await list(INTERN, it))?.usedBy).toBe(2);
    await pull(approver, v[1]);
    // The intern: nothing about v1, by any read.
    expect(await list(INTERN, it)).toBeUndefined();
    await expect(R.readItem({ audiences: [...INTERN] }, it, { db })).rejects.toMatchObject({ name: 'LibraryNotFound' });
    await expect(dl(ivy, it, v[0], INTERN)).rejects.toMatchObject({ name: 'LibraryNotFound' });
    expect(await I.pullStatus({ email: ivy, deviceId: DEV, versionIds: [v[1].id] }, { db })).toEqual({ [v[1].id]: 'pulled' }); // still warned
    expect(await I.pullReplacements([v[1].id], [...INTERN], { db })).toEqual({});
    // The employee: v1 is listed with its own audience, and offered as the replacement.
    expect(await list(ALL, it)).toMatchObject({ versionId: v[0].id, audience: 'employees' });
    expect(await I.pullReplacements([v[1].id], [...ALL], { db })).toEqual({ [v[1].id]: { versionId: v[0].id, versionNumber: 1 } });
    // The audience on v1 is its own, and the trigger refuses any change to it.
    await expect(db.query("UPDATE library_versions SET approved_audience = 'employees_and_interns' WHERE id = :id", { replacements: { id: v[0].id } }))
      .rejects.toMatchObject({ parent: { code: '23514' } });
    ps.takeSqlErrors();
  });

  it('M0 Q3 = B: two Library approvers pull at the same moment: one success, one 409 NotPullable, one record', async () => {
    const a = email('ali'), b = email('ali2');
    const { item: it, v } = await item([{ by: email('dana'), audience: 'employees' }, { by: email('sam'), audience: 'employees' }]);
    const both = [a, b];
    const out = await Promise.allSettled(both.map((who) => P.pullVersion({ puller: { email: who, isApprover: true }, libraryApprovers: both, versionId: v[1].id,
      pullKey: key(), sha256: v[1].sha, reason: 'Unsafe' }, { db: db as never })));
    expect(out.filter((o) => o.status === 'fulfilled')).toHaveLength(1);
    expect((out.find((o) => o.status === 'rejected') as PromiseRejectedResult).reason).toMatchObject({ errorClass: 'NotPullable' });
    expect(await stateOf(it, v[1])).toMatchObject({ status: 'pulled', live: v[0].id, pulls: 1 });
    // The same pull again (same key) is a replay with no second record.
    const kk = key();
    const c = await item([{ by: email('dana'), audience: 'employees' }]);
    await pull(a, c.v[0], { pullKey: kk });
    expect(await pull(a, c.v[0], { pullKey: kk })).toMatchObject({ replayed: true });
    expect((await stateOf(c.item, c.v[0])).pulls).toBe(1);
  });
});

// A second block (the hooks above are file-wide), so neither callback passes the 100-line function limit.
describeIfDb('pulling on Postgres (LB4.4): C16, D2, D11', () => {
  it('C16: a Library approver pulls their own version: it is pulled and recorded, and nothing else goes live', async () => {
    const approver = email('ali');
    const { item: it, v } = await item([{ by: email('dana'), audience: 'employees' }, { by: approver, audience: 'employees' }]);
    expect(await pull(approver, v[1])).toMatchObject({ outcome: 'own_version', liveVersionId: null });
    expect(await stateOf(it, v[1])).toMatchObject({ status: 'pulled', live: null, pulls: 1 });
  });

  it('D2: an older version the approver submitted is never made live again', async () => {
    const approver = email('ali');
    const { item: it, v } = await item([{ by: approver, audience: 'employees' }, { by: email('sam'), audience: 'employees' }]);
    expect(await pull(approver, v[1])).toMatchObject({ outcome: 'own_replacement', liveVersionId: null });
    expect((await stateOf(it, v[1])).live).toBeNull();
  });

  it('D2: a submitter linked to the approver through a real persons row (D1 link 6) makes nothing live; the real lookup runs', async () => {
    const approver = email('ali'), linked = email('alias');
    const person = await seed.person(approver);
    const lead = await seed.lead(linked);
    await seed.setPerson('leads', lead, person);
    const { item: it, v } = await item([{ by: linked, audience: 'employees' }, { by: email('sam'), audience: 'employees' }]);
    expect(await pull(approver, v[1])).toMatchObject({ outcome: 'own_replacement', liveVersionId: null }); // default lookup: createLinkedPeople
    expect((await stateOf(it, v[1])).live).toBeNull();
    // Without the link, the same shape restores v1.
    const other = await item([{ by: email('dana'), audience: 'employees' }, { by: email('sam'), audience: 'employees' }]);
    expect(await pull(approver, other.v[1])).toMatchObject({ outcome: 'restored', liveVersionId: other.v[0].id });
  });

  it('D2: a REAL SQL error thrown in the lookup: only the savepoint rolls back, the pull succeeds, nothing else is live', async () => {
    const approver = email('ali');
    const { item: it, v } = await item([{ by: email('dana'), audience: 'employees' }, { by: email('sam'), audience: 'employees' }]);
    const out = await pull(approver, v[1], {}, { log: () => undefined, linkedPeople: async (_e, t) => {
      await db.query('SELECT * FROM library_no_such_table', { transaction: t ?? undefined });
      return clear(_e);
    } });
    expect(out).toMatchObject({ status: 'pulled', outcome: 'lookup_unclear', liveVersionId: null });
    expect(await stateOf(it, v[1])).toMatchObject({ status: 'pulled', live: null, pulls: 1 });
    const errors = ps.takeSqlErrors();
    expect(errors.length).toBeGreaterThan(0);
    expect(errors.every((e) => e.code === '42P01')).toBe(true);
  });

  it('D2: a real SQL error the lookup catches itself (query_failed) leaves the transaction usable: the savepoint is what makes that true', async () => {
    const approver = email('ali');
    const { item: it, v } = await item([{ by: email('dana'), audience: 'employees' }, { by: email('sam'), audience: 'employees' }]);
    const out = await pull(approver, v[1], {}, { log: () => undefined, linkedPeople: async (_e, t) => {
      try { await db.query('SELECT no_such_column FROM library_items', { transaction: t ?? undefined }); } catch { return { clear: false, reason: 'query_failed', detail: { sqlCode: '42703' } }; }
      return clear(_e);
    } });
    expect(out).toMatchObject({ outcome: 'lookup_unclear', liveVersionId: null });
    expect(await stateOf(it, v[1])).toMatchObject({ status: 'pulled', live: null, pulls: 1 });
    expect(ps.takeSqlErrors().map((e) => e.code)).toEqual(['42703']);
  });

  it('D2: an unclear lookup still pulls and makes nothing live', async () => {
    const approver = email('ali');
    const { item: it, v } = await item([{ by: email('dana'), audience: 'employees' }, { by: email('sam'), audience: 'employees' }]);
    const out = await pull(approver, v[1], {}, { log: () => undefined, linkedPeople: async () => ({ clear: false, reason: 'missing_record', detail: { link: 'leads.by_id' } }) });
    expect(out).toMatchObject({ outcome: 'lookup_unclear', liveVersionId: null });
    expect((await stateOf(it, v[1])).live).toBeNull();
  });

  it('D2: a lost connection saves nothing: the version stays approved and live, with no record', async () => {
    const approver = email('ali');
    const { item: it, v } = await item([{ by: email('dana'), audience: 'employees' }, { by: email('sam'), audience: 'employees' }]);
    await expect(pull(approver, v[1], {}, { log: () => undefined, linkedPeople: async (e, t) => {
      const me = await db.query<{ pid: number }>('SELECT pg_backend_pid() AS pid', { transaction: t ?? undefined, type: QueryTypes.SELECT });
      await db.query('SELECT pg_terminate_backend(:pid)', { replacements: { pid: me[0].pid } }); // from another connection
      await new Promise((ok) => setTimeout(ok, 300));
      return clear(e);
    } })).rejects.toBeTruthy();
    expect(await stateOf(it, v[1])).toEqual({ live: v[1].id, status: 'approved', audience: 'employees', pulls: 0 });
    ps.takeSqlErrors(); // the terminated connection's own errors
  });

  it('D11: "used by" counts each person once across devices, and goes down only when they remove it from all of them', async () => {
    const a = email('ann'), b = email('ben');
    const { item: it, v } = await item([{ by: email('dana'), audience: 'employees' }]);
    await dl(a, it, v[0], ALL, DEV); await report(a, it, 1, v[0].id, DEV);
    await dl(a, it, v[0], ALL, DEV2); await report(a, it, 1, v[0].id, DEV2);
    await dl(b, it, v[0]); await report(b, it, 1, v[0].id);
    expect((await list(ALL, it))?.usedBy).toBe(2);
    await report(a, it, 2, null, DEV);
    expect((await list(ALL, it))?.usedBy).toBe(2); // still on Ann's second computer
    await report(a, it, 2, null, DEV2);
    expect((await list(ALL, it))?.usedBy).toBe(1);
    await report(b, it, 2, null);
    expect((await list(ALL, it))?.usedBy).toBe(0);
    // The count names nobody: the list row has no email anywhere in it.
    expect(JSON.stringify(await list(ALL, it))).not.toMatch(/@pull\.test/);
  });
});
