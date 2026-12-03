jest.mock('../../../config/database', () => ({ sequelize: { query: jest.fn(), transaction: jest.fn() } }));
jest.mock('../../board/boardPeople', () => ({ requesterNames: jest.fn(async () => () => undefined) }));
import { buildEnvelope, sha256Hex } from '../libraryHash';
import { changesProblem, downloadVersion, planChanges, pullStatus, reportState, type InstallChange } from '../libraryInstalls';
import { fakeInstallDb } from './fixtures/fakeInstallDb';

/**
 * LB4.1 (CC-20261201-hn2n): Add to mine on the server, against fakeInstallDb (the same unique rules as the real tables,
 * and a rollback on throw). Proves (a) a version is returned only when it is the live, approved one the person may see,
 * and the grant is saved before anything is returned (C12); (b) the D11 install-state rules: repeats, late reports, gaps,
 * a lower unused number, conflicts, 0/1/100/101 changes, no grant = none, missing or hidden = the same success with
 * nothing saved, two devices and two accounts; (c) pull status answers only for granted versions.
 * Real Postgres (locks, FOR SHARE, the unique indexes): libraryInstalls.integration.test.ts in CI.
 */
const ALL = ['employees', 'employees_and_interns'] as const;
const INTERN = ['employees_and_interns'] as const;
const ME = 'Emma.Employee@example.test', me = ME.toLowerCase();
const DEV = 'device-aaaaaaaaaaaaaaaa', DEV2 = 'device-bbbbbbbbbbbbbbbb';
const uuid = (n: number) => `aaaaaaaa-0000-4000-8000-${String(n).padStart(12, '0')}`;

function world() {
  const f = fakeInstallDb();
  const add = (o: { audience?: string; status?: string; name?: string } = {}) => {
    const item = f.id(), v = f.id();
    const envelope = buildEnvelope({ type: 'skill', name: o.name || 'team-notes', fields: { description: 'd' }, files: [{ path: 'SKILL.md', text: 'x' }] });
    f.s.versions.push({ id: v, item, status: o.status || 'approved', audience: o.audience === undefined ? 'employees' : o.audience, envelope, sha256: sha256Hex(envelope), number: 1 });
    f.s.items.push({ id: item, type: 'skill', name: o.name || 'team-notes', live: v });
    return { item, v };
  };
  const newVersion = (item: string) => {
    const old = f.s.versions.find((x) => x.item === item)!, v = f.id();
    f.s.versions.push({ ...old, id: v, number: 2 });
    f.s.items.find((i) => i.id === item)!.live = v;
    return v;
  };
  const dl = (item: string, v: string, o: { email?: string; device?: string; audiences?: readonly string[] } = {}) =>
    // any: tests pass audience lists as plain strings (including ones a caller should never hold); the service re-checks them.
    downloadVersion({ email: o.email || ME, audiences: (o.audiences || ALL) as any, itemId: item, versionId: v, deviceId: o.device || DEV }, { db: f.db });
  const report = (item: string, changes: InstallChange[], o: { email?: string; device?: string } = {}) =>
    reportState({ email: o.email || ME, itemId: item, deviceId: o.device || DEV, changes }, { db: f.db });
  const row = (item: string, o: { email?: string; device?: string } = {}) => f.s.installs.find((x) => x.item === item && x.me === (o.email || me) && x.device === (o.device || DEV));
  return { f, add, newVersion, dl, report, row };
}
const ch = (n: number, versionId: string | null, id = uuid(n)): InstallChange => ({ changeId: id, number: n, versionId });
const err = async (p: Promise<unknown>) => p.then(() => { throw new Error('expected a refusal'); }, (e) => e);

describe('downloadVersion (a): one live, approved version, the grant first (C8, C12, D12 rule 1)', () => {
  it('happy: returns the exact envelope and its sha256, and saves one grant for this person and device', async () => {
    const w = world(); const { item, v } = w.add();
    const out = await w.dl(item, v);
    expect(sha256Hex(out.envelope)).toBe(out.sha256);
    expect(out).toMatchObject({ itemId: item, versionId: v, type: 'skill', name: 'team-notes' });
    expect(w.f.s.grants).toEqual([{ me, version: v, device: DEV }]);
    // The grant is written before the function returns content: the last statement is the grant, inside the transaction.
    const sqls = w.f.s.calls.map((c) => c.sql);
    expect(sqls[sqls.length - 1]).toMatch(/INSERT INTO library_grants/);
    expect(sqls[0]).toMatch(/FOR SHARE OF v/);
    expect(sqls[0]).toMatch(/v\.status = 'approved' AND v\.approved_audience IN \(:libraryAudiences\)/);
  });
  it('idempotent: a second download of the same version uses the same grant', async () => {
    const w = world(); const { item, v } = w.add();
    await w.dl(item, v); await w.dl(item, v);
    expect(w.f.s.grants.length).toBe(1);
    await w.dl(item, v, { device: DEV2 });
    expect(w.f.s.grants.length).toBe(2);
  });
  it('never returns a pulled, unapproved, hidden or missing version: the same NotFound, and no grant', async () => {
    // any: a version with no approved audience is deliberately outside the fake's typed row shape.
    for (const o of [{ status: 'pulled' }, { status: 'submitted' }, { status: 'rejected' }, { audience: null as any }]) {
      const w = world(); const { item, v } = w.add(o);
      expect((await err(w.dl(item, v))).name).toBe('LibraryNotFound');
      expect(w.f.s.grants).toEqual([]);
    }
    const w = world(); const { item, v } = w.add({ audience: 'employees' });
    expect((await err(w.dl(item, v, { audiences: INTERN }))).name).toBe('LibraryNotFound'); // an intern, employee-only item
    expect((await err(w.dl(item, v, { audiences: [] }))).name).toBe('LibraryNotFound');
    expect((await err(w.dl(uuid(999), v))).name).toBe('LibraryNotFound');
    expect((await err(w.dl('not-an-id', v))).name).toBe('LibraryNotFound');
    expect(w.f.s.grants).toEqual([]);
  });
  it('an older version of a live item is refused (LiveVersionChanged), with no grant and no content', async () => {
    const w = world(); const { item, v } = w.add(); w.newVersion(item);
    const e = await err(w.dl(item, v));
    expect(e.errorClass).toBe('LiveVersionChanged');
    expect(w.f.s.grants).toEqual([]);
  });
  it('a stored envelope that does not match its sha256 is never sent, and the grant is rolled back', async () => {
    const w = world(); const { item, v } = w.add();
    w.f.s.versions[0].envelope += ' ';
    expect((await err(w.dl(item, v))).name).toBe('LibraryHashMismatch');
    expect(w.f.s.grants).toEqual([]);
  });
  it('the code repeats the audience and status check even if the query let a row through', async () => {
    const w = world(); const { item, v } = w.add({ audience: 'employees' });
    const real = w.f.db.query;
    // any: the wrapper forwards whatever query options the service passes; it only rewrites replacements on one query.
    w.f.db.query = async (sql: string, o: any) => (/FOR SHARE/.test(sql) ? (await real(sql, { replacements: { ...o.replacements, libraryAudiences: ALL } }))
      : real(sql, o));
    expect((await err(w.dl(item, v, { audiences: INTERN }))).name).toBe('LibraryNotFound');
    expect(w.f.s.grants).toEqual([]);
  });
  it('the code-level status re-check refuses on its own: a row the query let through that is pulled or not approved', async () => {
    for (const status of ['pulled', 'submitted', 'rejected']) {
      const w = world(); const { item, v } = w.add();
      const real = w.f.db.query;
      // any: the wrapper forwards whatever query options the service passes; it only changes the status on the download row.
      w.f.db.query = async (sql: string, o: any) => {
        const rows = await real(sql, o);
        return /FOR SHARE/.test(sql) ? (rows as Array<Record<string, unknown>>).map((r) => ({ ...r, status })) : rows;
      };
      expect([status, (await err(w.dl(item, v))).name]).toEqual([status, 'LibraryNotFound']);
      expect(w.f.s.grants).toEqual([]);
    }
  });
  it('a bad device id is Invalid before any query', async () => {
    const w = world(); const { item, v } = w.add();
    // any: the readonly test tuple stands in for the session's audience list type.
    expect((await err(downloadVersion({ email: ME, audiences: ALL as any, itemId: item, versionId: v, deviceId: 'short' }, { db: w.f.db }))).name).toBe('LibraryInvalid');
    expect(w.f.s.calls).toEqual([]);
  });
  it('a database error while saving the grant returns nothing and saves nothing', async () => {
    const w = world(); const { item, v } = w.add();
    w.f.s.fail = { failOn: 'library_grants', error: Object.assign(new Error('x'), { parent: { code: '57014' } }) };
    await err(w.dl(item, v));
    expect(w.f.s.grants).toEqual([]);
  });
});

describe('reportState (b): what is installed now (D11)', () => {
  async function granted(w: ReturnType<typeof world>, o: { device?: string; email?: string } = {}) {
    const { item, v } = w.add(); await w.dl(item, v, o); return { item, v };
  }
  it('v1 to v2, then remove: the row ends at none, not back at v1 ("used by" goes to 0)', async () => {
    const w = world(); const { item, v } = await granted(w);
    const v2 = w.newVersion(item); await w.dl(item, v2);
    await w.report(item, [ch(1, v), ch(2, v2), ch(3, null)]);
    expect(w.row(item)).toMatchObject({ version: null, last: 3 });
    expect(w.f.s.events.map((e) => [e.number, e.version])).toEqual([[1, v], [2, v2], [3, null]]);
  });
  it('a repeated report changes nothing; a late report never replaces a newer one', async () => {
    const w = world(); const { item, v } = await granted(w);
    const v3 = w.newVersion(item); await w.dl(item, v3);
    await w.report(item, [ch(4, v3)]); // v3 online
    await w.report(item, [ch(2, v)]); // the offline restore of v1, reported late
    expect(w.row(item)).toMatchObject({ version: v3, last: 4 });
    expect(w.f.s.events.length).toBe(2);
    await w.report(item, [ch(2, v), ch(4, v3)]); // repeated
    expect(w.f.s.events.length).toBe(2);
    expect(w.row(item)).toMatchObject({ version: v3, last: 4 });
  });
  it('gaps are allowed, and a lower unused number saves its event without moving the row', async () => {
    const w = world(); const { item, v } = await granted(w);
    await w.report(item, [ch(5, v)]);
    await w.report(item, [ch(9, null)]);
    await w.report(item, [ch(7, v)]);
    expect(w.row(item)).toMatchObject({ version: null, last: 9 });
    expect(w.f.s.events.map((e) => e.number)).toEqual([5, 9, 7]);
  });
  it('a number used by another change id refuses the whole group (InstallConflict) and changes nothing', async () => {
    const w = world(); const { item, v } = await granted(w);
    await w.report(item, [ch(1, v), ch(2, null)]);
    const before = JSON.stringify(w.f.s.events);
    const e = await err(w.report(item, [ch(2, v, uuid(200)), ch(3, v, uuid(300))])); // an old copy of the Claude folder reused 2
    expect(e.errorClass).toBe('InstallConflict');
    expect(e.detail).toEqual({ lastChangeNumber: 2 });
    expect(JSON.stringify(w.f.s.events)).toBe(before);
    expect(w.row(item)).toMatchObject({ version: null, last: 2 });
    // The board renumbers above 2, with the same ids and order, and sends again: accepted.
    await w.report(item, [ch(3, v, uuid(200)), ch(4, v, uuid(300))]);
    expect(w.row(item)).toMatchObject({ version: v, last: 4 });
  });
  it('0, 1, 100 changes are taken; 101, repeated ids or numbers that do not go up are Invalid', async () => {
    const w = world(); const { item, v } = await granted(w);
    expect(await w.report(item, [])).toEqual({ received: 0 });
    expect(w.f.s.events.length).toBe(0);
    expect(await w.report(item, [ch(1, v)])).toEqual({ received: 1 });
    const hundred = Array.from({ length: 100 }, (_, i) => ch(i + 2, i % 2 ? v : null));
    expect(await w.report(item, hundred)).toEqual({ received: 100 });
    expect(w.row(item)!.last).toBe(101);
    const many = Array.from({ length: 101 }, (_, i) => ch(i + 200, v));
    expect((await err(w.report(item, many))).name).toBe('LibraryInvalid');
    expect((await err(w.report(item, [ch(400, v), ch(400, v, uuid(401))]))).name).toBe('LibraryInvalid');
    expect((await err(w.report(item, [ch(402, v), ch(402, v)]))).name).toBe('LibraryInvalid');
    expect(changesProblem([ch(3, v), ch(2, v)])).toBe('numbers must go up');
    expect(changesProblem([{ changeId: 'x', number: 1, versionId: null }])).toBe('malformed change');
    expect(changesProblem([{ changeId: uuid(1), number: 0, versionId: null }])).toBe('malformed change');
    expect(changesProblem([{ changeId: uuid(1), number: 1, versionId: 'bad' }])).toBe('malformed version id');
    // One change id twice in one report, even with different numbers (and in another letter case), is refused.
    expect(changesProblem([{ changeId: uuid(7), number: 1, versionId: null }, { changeId: uuid(7).toUpperCase(), number: 2, versionId: null }])).toBe('repeated change id');
  });
  it('a version with no grant for this person and device is recorded as none, with no version id saved; then one with a grant counts', async () => {
    const w = world(); const { item, v } = await granted(w);
    const v2 = w.newVersion(item); // never downloaded by this person
    await w.dl(item, v2, { device: DEV2 }); // granted on another device only
    await w.report(item, [ch(1, v2)]);
    expect(w.row(item)).toMatchObject({ version: null, last: 1 });
    expect(w.f.s.events[0]).toMatchObject({ version: null, detail: JSON.stringify({ state: 'none' }) });
    await w.dl(item, v2, { email: 'other@example.test' }); // granted to another person on this device id
    await w.report(item, [ch(2, v2)]);
    expect(w.row(item)).toMatchObject({ version: null, last: 2 });
    await w.report(item, [ch(3, v)]);
    expect(w.row(item)).toMatchObject({ version: v, last: 3 });
  });
  it('a missing item, a hidden one, or one never granted here: the same success, and nothing is saved', async () => {
    const w = world(); const { item } = w.add();
    const answers = [await w.report(uuid(77), [ch(1, null)]), await w.report(item, [ch(1, uuid(5))]), await w.report(item, [ch(1, null)])];
    expect(answers).toEqual([{ received: 1 }, { received: 1 }, { received: 1 }]);
    expect(w.f.s.installs).toEqual([]); expect(w.f.s.events).toEqual([]);
  });
  it('a pull or loss of access never blocks a report (no status or audience is read)', async () => {
    const w = world(); const { item, v } = await granted(w);
    w.f.s.versions[0].status = 'pulled'; w.f.s.versions[0].audience = 'employees';
    w.f.s.items[0].live = null;
    await w.report(item, [ch(1, v)]);
    expect(w.row(item)).toMatchObject({ version: v, last: 1 });
    expect(w.f.s.calls.some((c) => /libraryAudiences/.test(JSON.stringify(c.r)) && /library_installs/.test(c.sql))).toBe(false);
  });
  it('two devices, and two accounts on one device, each keep their own row and numbers', async () => {
    const w = world(); const { item, v } = await granted(w);
    await w.dl(item, v, { device: DEV2 });
    await w.dl(item, v, { email: 'b@example.test' });
    await w.report(item, [ch(1, v), ch(2, v), ch(3, v)]);
    await w.report(item, [ch(4, null, uuid(44))], { email: 'b@example.test' });
    await w.report(item, [ch(5, null)]);
    await w.report(item, [ch(1, v, uuid(11))], { device: DEV2 });
    expect(w.row(item)).toMatchObject({ version: null, last: 5 });
    expect(w.row(item, { email: 'b@example.test' })).toMatchObject({ version: null, last: 4 });
    expect(w.row(item, { device: DEV2 })).toMatchObject({ version: v, last: 1 });
  });
  it('a database error part way saves nothing (one transaction)', async () => {
    const w = world(); const { item, v } = await granted(w);
    w.f.s.fail = { failOn: 'UPDATE library_installs', error: Object.assign(new Error('x'), { parent: { code: '40P01' } }) };
    await err(w.report(item, [ch(1, v), ch(2, null)]));
    expect(w.f.s.events).toEqual([]); expect(w.f.s.installs).toEqual([]);
    await w.report(item, [ch(1, v), ch(2, null)]); // the board's retry at the next check
    expect(w.row(item)).toMatchObject({ version: null, last: 2 });
    expect(w.f.s.events.length).toBe(2);
  });
  it('planChanges: skips recorded ids, takes new ones, and finds a conflict anywhere in the group', () => {
    const seen = [{ change_id: uuid(1), change_number: 1 }, { change_id: uuid(2), change_number: 2 }];
    expect(planChanges([ch(1, null), ch(2, null), ch(3, null)], seen)).toEqual({ conflict: false, fresh: [ch(3, null)] });
    expect(planChanges([ch(3, null), ch(2, null, uuid(9))], seen).conflict).toBe(true);
    expect(planChanges([ch(1, null, uuid(1).toUpperCase())], seen)).toEqual({ conflict: false, fresh: [] });
  });
});

describe('pullStatus (c): only versions granted to this person AND device', () => {
  it('pulled, not pulled, and unknown for everything else (the same as missing)', async () => {
    const w = world(); const a = w.add(), b = w.add({ name: 'team-b' }), c = w.add({ name: 'team-c' });
    await w.dl(a.item, a.v); await w.dl(b.item, b.v); await w.dl(c.item, c.v, { device: DEV2 });
    w.f.s.versions.find((x) => x.id === b.v)!.status = 'pulled'; // a test row marked pulled (LB4.4 builds pulling)
    const out = await pullStatus({ email: ME, deviceId: DEV, versionIds: [a.v, b.v.toUpperCase(), c.v, uuid(404), 'junk'] }, { db: w.f.db });
    expect(out).toEqual({ [a.v]: 'not_pulled', [b.v]: 'pulled', [c.v]: 'unknown', [uuid(404)]: 'unknown', junk: 'unknown' });
    const other = await pullStatus({ email: 'other@example.test', deviceId: DEV, versionIds: [b.v] }, { db: w.f.db });
    expect(other).toEqual({ [b.v]: 'unknown' });
  });
  it('limits: 100 ids at most, and a bad device is Invalid', async () => {
    const w = world();
    expect((await err(pullStatus({ email: ME, deviceId: DEV, versionIds: Array.from({ length: 101 }, (_, i) => uuid(i)) }, { db: w.f.db }))).name).toBe('LibraryInvalid');
    expect((await err(pullStatus({ email: ME, deviceId: 'x', versionIds: [] }, { db: w.f.db }))).name).toBe('LibraryInvalid');
    expect(await pullStatus({ email: ME, deviceId: DEV, versionIds: [] }, { db: w.f.db })).toEqual({});
  });
});
