/**
 * INTEGRATION TEST (LB4.1, CC-20261201-hn2n): Add to mine on a REAL Postgres, through the shared D8 setup
 * (db/__tests__/helpers/libraryPlatformSchema.ts), so the grants, installs and events tables, their unique indexes and the
 * append-only trigger are the ones startBoard() creates. Requires DATABASE_URL; the CI integration tier gives this file its
 * own empty database. Never point it at a real database.
 *
 * What it proves:
 *   C12/D12.1  a download commits its grant before returning; a pulled, unapproved, hidden or older version is never
 *              returned; a pull that is already under way when a download reads the row wins (FOR SHARE re-checks the
 *              row after the pull commits), and the download returns nothing and grants nothing
 *   T13        two downloads of the same version at once: one grant; two identical reports at once: one set of events;
 *              two reports with different ids for the same number at once: one wins, the other is InstallConflict
 *   D11        late, repeated and lower reports; no grant = none (no version id in the event); "used by" (listGlobal)
 *              goes 1 -> 0 after a remove, not back to the old version; pull status from a test row marked pulled
 * Every test also checks that no SQL error was recorded unless it caused one on purpose.
 */
import { closeLibraryPlatformSchema, type PlatformSchema } from '../../../db/__tests__/helpers/libraryPlatformSchema';

const HAS_DB = Boolean(process.env.DATABASE_URL);
const describeIfDb = HAS_DB ? describe : describe.skip;
if (!HAS_DB) {
  // eslint-disable-next-line no-console
  console.warn('[libraryInstalls.integration] SKIPPED: no DATABASE_URL. These prove Add to mine against a real Postgres; without one they are not evidence.');
}

jest.setTimeout(240_000);
let ps: PlatformSchema;
let db: import('sequelize').Sequelize;
let I: typeof import('../libraryInstalls');
let R: typeof import('../libraryRead');
let H: typeof import('../libraryHash');
const ALL = ['employees', 'employees_and_interns'] as const;
const INTERN = ['employees_and_interns'] as const;

if (HAS_DB) {
  beforeAll(async () => {
    const { setupLibraryPlatformSchema } = await import('../../../db/__tests__/helpers/libraryPlatformSchema');
    ps = await setupLibraryPlatformSchema();
    db = ps.sequelize;
    I = await import('../libraryInstalls');
    R = await import('../libraryRead');
    H = await import('../libraryHash');
    ps.assertNoSqlErrors();
  });
  afterEach(() => { if (ps) ps.assertNoSqlErrors(); });
  afterAll(async () => { await closeLibraryPlatformSchema(); });
}

let n = 0;
const person = (label: string) => `${label}.${++n}.${Date.now() % 100000}@install.test`;
const DEV = 'device-integration-000001', DEV2 = 'device-integration-000002';
const cid = (k: number) => `cccccccc-0000-4000-8000-${String(k).padStart(12, '0')}`;
const one = async <T extends object>(sql: string, replacements: Record<string, unknown> = {}) =>
  (await db.query<T>(sql, { replacements, type: (await import('sequelize')).QueryTypes.SELECT }))[0];
const count = async (sql: string, r: Record<string, unknown>) => Number((await one<{ n: string }>(sql, r)).n);

/** A live, approved item with its own audience on the version (C8). */
async function liveItem(name: string, audience = 'employees'): Promise<{ item: string; v: string }> {
  const owner = 'owner@install.test';
  const item = await one<{ id: string }>("INSERT INTO library_items (type, name, owner_email) VALUES ('skill', :name, :owner) RETURNING id", { name, owner });
  const v = await version(item.id, name, `${name}-1`, 1);
  await db.query("UPDATE library_versions SET status = 'approved', approved_audience = :audience WHERE id = :v", { replacements: { audience, v } });
  await db.query('UPDATE library_items SET live_version_id = :v WHERE id = :id', { replacements: { v, id: item.id } });
  return { item: item.id, v };
}
async function version(item: string, name: string, key: string, number: number): Promise<string> {
  const envelope = H.buildEnvelope({ type: 'skill', name, fields: { description: 'd' }, files: [{ path: 'SKILL.md', text: `---\nname: ${name}\n---\n${key}\n` }] });
  const row = await one<{ id: string }>(`INSERT INTO library_versions (item_id, envelope, sha256, check_result, submitter_email, idempotency_key, status, version_number)
    VALUES (:item, :envelope, :sha, '{"blocked":false,"findings":[]}'::jsonb, 'owner@install.test', :key, 'submitted', :number) RETURNING id`,
  { item, envelope, sha: H.sha256Hex(envelope), key, number });
  return row.id;
}
async function makeLive(item: string, name: string, key: string, number: number): Promise<string> {
  const v = await version(item, name, key, number);
  await db.query("UPDATE library_versions SET status = 'approved', approved_audience = 'employees' WHERE id = :v", { replacements: { v } });
  await db.query('UPDATE library_items SET live_version_id = :v WHERE id = :item', { replacements: { v, item } });
  return v;
}
const dl = (email: string, item: string, v: string, o: { audiences?: readonly string[]; device?: string } = {}) =>
  // any: tests pass audience lists as plain strings (including ones a caller should never hold); the service re-checks them.
  I.downloadVersion({ email, audiences: (o.audiences || ALL) as any, itemId: item, versionId: v, deviceId: o.device || DEV }, { db });
const report = (email: string, item: string, changes: Array<{ changeId: string; number: number; versionId: string | null }>, device = DEV) =>
  I.reportState({ email, itemId: item, deviceId: device, changes }, { db });
const row = (email: string, item: string, device = DEV) =>
  one<{ version_id: string | null; last_change_number: number }>('SELECT version_id, last_change_number FROM library_installs WHERE person_email = :email AND item_id = :item AND device_id = :device', { email, item, device });
const grants = (email: string) => count('SELECT count(*) AS n FROM library_grants WHERE person_email = :email', { email });
// any: the readonly test tuple stands in for the session's audience list type.
const usedBy = async (item: string) => (await R.listGlobal({ email: 'viewer@install.test', audiences: ALL as any }, { type: null, page: 1 }, { db, names: async () => () => undefined }))
  .items.find((i) => i.id === item)?.usedBy;

describeIfDb('Add to mine on Postgres (LB4.1)', () => {
  it('download: envelope and hash, the grant committed; never pulled, unapproved, hidden or older', async () => {
    const me = person('emma'); const { item, v } = await liveItem(`team-dl-${n}`);
    const out = await dl(me, item, v);
    expect(H.sha256Hex(out.envelope)).toBe(out.sha256);
    expect(await grants(me)).toBe(1);
    await dl(me, item, v);
    expect(await grants(me)).toBe(1); // the same grant again
    await expect(dl(person('ivy'), item, v, { audiences: INTERN })).rejects.toMatchObject({ name: 'LibraryNotFound' });
    const v2 = await makeLive(item, `team-dl-${n}`, `team-dl-${n}-2`, 2);
    await expect(dl(me, item, v)).rejects.toMatchObject({ errorClass: 'LiveVersionChanged' });
    await db.query("UPDATE library_versions SET status = 'pulled', pulled_at = NOW() WHERE id = :v2", { replacements: { v2 } }); // a test row marked pulled
    await expect(dl(me, item, v2)).rejects.toMatchObject({ name: 'LibraryNotFound' });
    expect(await grants(me)).toBe(1);
  });

  it('a pull already under way wins: the download waits on the row, then returns nothing and grants nothing', async () => {
    const me = person('emma'); const { item, v } = await liveItem(`team-race-${n}`);
    const pull = await db.transaction();
    await db.query("UPDATE library_versions SET status = 'pulled', pulled_at = NOW() WHERE id = :v", { replacements: { v }, transaction: pull });
    const waiting = dl(me, item, v).then(() => 'returned', (e) => e.name);
    await new Promise((ok) => setTimeout(ok, 300));
    await pull.commit();
    expect(await waiting).toBe('LibraryNotFound');
    expect(await grants(me)).toBe(0);
  });

  it('two downloads at once: one grant; two identical reports at once: one set of events', async () => {
    const me = person('emma'); const { item, v } = await liveItem(`team-twice-${n}`);
    await Promise.all([dl(me, item, v), dl(me, item, v)]);
    expect(await grants(me)).toBe(1);
    const changes = [{ changeId: cid(1), number: 1, versionId: v }, { changeId: cid(2), number: 2, versionId: null }, { changeId: cid(3), number: 3, versionId: v }];
    await Promise.all([report(me, item, changes), report(me, item, changes)]);
    expect(await count("SELECT count(*) AS n FROM library_events WHERE kind = 'install_change' AND person_email = :me", { me })).toBe(3);
    expect(await row(me, item)).toMatchObject({ version_id: v, last_change_number: 3 });
  });

  it('two reports for the same number with different ids at once: one wins, the other is InstallConflict and saves nothing', async () => {
    const me = person('emma'); const { item, v } = await liveItem(`team-clash-${n}`);
    await dl(me, item, v);
    const got = await Promise.allSettled([report(me, item, [{ changeId: cid(10), number: 1, versionId: v }]), report(me, item, [{ changeId: cid(11), number: 1, versionId: null }])]);
    expect(got.filter((g) => g.status === 'fulfilled').length).toBe(1);
    const lost = got.find((g) => g.status === 'rejected') as PromiseRejectedResult;
    expect(lost.reason).toMatchObject({ errorClass: 'InstallConflict', detail: { lastChangeNumber: 1 } });
    expect(await count("SELECT count(*) AS n FROM library_events WHERE kind = 'install_change' AND person_email = :me", { me })).toBe(1);
  });

  it('D11: v1, v2, remove gives none ("used by" 1 then 0); late and lower reports never replace a newer one', async () => {
    const me = person('emma'); const { item, v } = await liveItem(`team-d11-${n}`);
    await dl(me, item, v);
    await report(me, item, [{ changeId: cid(20), number: 1, versionId: v }]);
    expect(await usedBy(item)).toBe(1);
    const v2 = await makeLive(item, `team-d11-${n}`, `team-d11-${n}-2`, 2);
    await dl(me, item, v2);
    await report(me, item, [{ changeId: cid(21), number: 2, versionId: v2 }, { changeId: cid(22), number: 3, versionId: null }]);
    expect(await row(me, item)).toMatchObject({ version_id: null, last_change_number: 3 });
    expect(await usedBy(item)).toBe(0);
    await report(me, item, [{ changeId: cid(23), number: 6, versionId: v2 }]);
    await report(me, item, [{ changeId: cid(24), number: 5, versionId: v }]); // late
    await report(me, item, [{ changeId: cid(23), number: 6, versionId: v2 }]); // repeated
    expect(await row(me, item)).toMatchObject({ version_id: v2, last_change_number: 6 });
    expect(await count("SELECT count(*) AS n FROM library_events WHERE kind = 'install_change' AND person_email = :me", { me })).toBe(5);
  });

  it('no grant for this person and device is recorded as none with no version id; a missing item saves nothing', async () => {
    const me = person('emma'); const { item, v } = await liveItem(`team-nogrant-${n}`);
    await dl(me, item, v, { device: DEV2 });
    expect(await report(me, item, [{ changeId: cid(30), number: 1, versionId: v }])).toEqual({ received: 1 }); // never downloaded to DEV
    expect(await row(me, item)).toBeUndefined();
    await dl(me, item, v);
    const v9 = await version(item, `team-nogrant-${n}`, `team-nogrant-${n}-9`, 9); // a version never granted
    await report(me, item, [{ changeId: cid(31), number: 1, versionId: v9 }]);
    expect(await row(me, item)).toMatchObject({ version_id: null, last_change_number: 1 });
    const ev = await one<{ version_id: string | null }>("SELECT version_id FROM library_events WHERE change_id = :c", { c: cid(31) });
    expect(ev.version_id).toBeNull();
    expect(await report(me, cid(999), [{ changeId: cid(32), number: 1, versionId: null }])).toEqual({ received: 1 });
  });

  it('pull status answers only for granted versions, from a test row marked pulled', async () => {
    const me = person('emma'); const { item, v } = await liveItem(`team-status-${n}`);
    await dl(me, item, v);
    expect(await I.pullStatus({ email: me, deviceId: DEV, versionIds: [v] }, { db })).toEqual({ [v]: 'not_pulled' });
    await db.query("UPDATE library_versions SET status = 'pulled', pulled_at = NOW() WHERE id = :v", { replacements: { v } });
    expect(await I.pullStatus({ email: me, deviceId: DEV, versionIds: [v, cid(40)] }, { db })).toEqual({ [v]: 'pulled', [cid(40)]: 'unknown' });
    expect(await I.pullStatus({ email: me, deviceId: DEV2, versionIds: [v] }, { db })).toEqual({ [v]: 'unknown' });
    expect(await I.pullStatus({ email: person('other'), deviceId: DEV, versionIds: [v] }, { db })).toEqual({ [v]: 'unknown' });
  });
});
