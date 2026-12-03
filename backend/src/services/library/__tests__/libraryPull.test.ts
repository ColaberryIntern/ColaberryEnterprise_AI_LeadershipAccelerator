import { invalidPull, PULL_OUTCOMES, PULL_SQL, pullFingerprint, pullVersion, type PullInput, type PullOptions } from '../libraryPull';
import { SQL as DECIDE_SQL } from '../libraryDecide';
import type { LinkedPeople } from '../libraryPeople';
import { PULL_OUTCOME_VALUES } from '../../../routes/board/boardLibrarySchemas';
import { fakePullDb, pullState, pullWrites, resetPullDb } from './fixtures/fakePullDb';

/**
 * LB4.4 (CC-20261201-hn2n): pulling a version, on an in-memory database that answers exactly libraryPull's SQL and rolls
 * back like Postgres (fixtures/fakePullDb.ts). Proves the order of checks, M0 Q3 = B (only the Library approver), C8 (the
 * restored version keeps its OWN audience), C16 (pulling your own version makes nothing else live), D2 (the lookup in a
 * savepoint; unclear, failed or linked: nothing else live), replays and concurrency rules, and that nothing is logged
 * with an email or the reason. Real Postgres (locks, a real SQL error in the savepoint, a lost connection, two pulls at
 * once): libraryPull.integration.test.ts (CI).
 */
const ALI = 'ali@example.test', KES = 'kes@example.test', SAM = 'sam.sender@example.test', DANA = 'dana.writer@example.test';
const ITEM = '11111111-1111-4111-8111-111111111111', V1 = '22222222-2222-4222-8222-222222222221', V2 = '22222222-2222-4222-8222-222222222222';
const V3 = '22222222-2222-4222-8222-222222222223';
const SHA1 = '1'.repeat(64), SHA2 = '2'.repeat(64), SHA3 = '3'.repeat(64);
const REASON = 'It sends customer notes to an outside tool';
const group = (...emails: string[]): LinkedPeople => ({ clear: true, emails, records: { enrollment: [], admin: [], lead: [], identity: [], member: [], person: [], outside: [] } });
const unclear: LinkedPeople = { clear: false, reason: 'missing_record', detail: { link: 'leads.by_id', recordKind: 'lead', recordId: '42' } };

/** Item with v1 (employees, by Dana) and v2 (employees and interns, by Sam); v2 live. */
function world(o: { v2Status?: string; only?: boolean; v1Status?: string } = {}): void {
  resetPullDb();
  pullState.items = [{ id: ITEM, live_version_id: V2 }];
  pullState.versions = [
    ...(o.only ? [] : [{ id: V1, item_id: ITEM, sha256: SHA1, status: o.v1Status ?? 'approved', submitter_email: DANA, version_number: 1, approved_audience: 'employees' }]),
    { id: V2, item_id: ITEM, sha256: SHA2, status: o.v2Status ?? 'approved', submitter_email: SAM, version_number: 2, approved_audience: 'employees_and_interns' },
  ];
}
const input = (o: Partial<PullInput> = {}): PullInput => ({ puller: { email: ALI, isApprover: true }, libraryApprovers: [ALI], versionId: V2,
  pullKey: 'pull-key-0001', sha256: SHA2, reason: REASON, ...o });
const logs: string[] = [];
const opts = (o: Partial<PullOptions> = {}): PullOptions => ({ db: fakePullDb as never, linkedPeople: async (e) => group(e), log: (l) => logs.push(l), ...o });
const pull = (i: Partial<PullInput> = {}, o: Partial<PullOptions> = {}) => pullVersion(input(i), opts(o));
const live = () => pullState.items[0].live_version_id;
const statusOf = (id: string) => pullState.versions.find((v) => v.id === id)?.status;

beforeEach(() => { world(); logs.length = 0; });

describe('pullVersion: who and what', () => {
  it('input is checked before anything is read: a reason is required, with a hash and a key (400 Invalid)', async () => {
    for (const bad of [{ reason: '' }, { reason: '   ' }, { reason: 'x'.repeat(2001) }, { sha256: 'abc' }, { pullKey: 'short' }]) {
      await expect(pull(bad)).rejects.toMatchObject({ name: 'LibraryInvalid' });
    }
    expect(invalidPull(input({ reason: 'x'.repeat(2000) }))).toBe('');
    expect(pullState.calls).toEqual([]);
  });

  it.each([
    ['an employee', { email: 'emma@example.test', isApprover: false }],
    ['Kes, a board approver who is not the Library approver', { email: KES, isApprover: true }],
    ['an intern with management access', { email: 'ian@example.test', isApprover: false }],
    ['the Library approver\'s email without the board approver flag', { email: ALI, isApprover: false }],
  ])('only a Library approver can pull (M0 Q3 = B): %s is refused with 409 NotAllowed before any read', async (_l, puller) => {
    await expect(pull({ puller })).rejects.toMatchObject({ errorClass: 'NotAllowed' });
    expect(pullState.calls).toEqual([]);
    expect(statusOf(V2)).toBe('approved');
  });

  it('a malformed or missing version id is the same 404', async () => {
    await expect(pull({ versionId: 'nope' })).rejects.toMatchObject({ name: 'LibraryNotFound' });
    await expect(pull({ versionId: '99999999-9999-4999-8999-999999999999' })).rejects.toMatchObject({ name: 'LibraryNotFound' });
  });
});

describe('pullVersion: what goes live (C8, C16, D2)', () => {
  it('happy: pull v2, v1 goes live with ITS OWN audience (employees only), one event, the reason stays on the version', async () => {
    const out = await pull();
    expect(out).toEqual({ versionId: V2, itemId: ITEM, status: 'pulled', liveVersionId: V1, outcome: 'restored', replayed: false,
      replacement: { versionId: V1, versionNumber: 1, audience: 'employees' } });
    expect(statusOf(V2)).toBe('pulled'); expect(live()).toBe(V1);
    expect(pullState.versions.find((v) => v.id === V1)?.approved_audience).toBe('employees'); // C8: never widened to v2's
    expect(pullState.versions.find((v) => v.id === V2)?.decision_note).toBe(REASON);
    expect(pullState.events).toHaveLength(1);
    expect(pullState.events[0]).toMatchObject({ kind: 'pulled', version_id: V2, actor_email: ALI });
    expect(pullState.events[0].detail).toMatchObject({ pullKey: 'pull-key-0001', sha256: SHA2, reasonLength: REASON.length, outcome: 'restored', previousLiveVersionId: V2 });
    expect(JSON.stringify(pullState.events[0].detail)).not.toContain(REASON); // the event keeps the length, never the text
  });

  it('locks in the same order as approval: the item, then the version (and only then the earlier version)', async () => {
    await pull();
    const order = pullState.calls.filter((c) => ['head', 'lockItem', 'lockVersion', 'earlier'].includes(c));
    expect(order).toEqual(['head', 'lockItem', 'lockVersion', 'earlier']);
    expect(PULL_SQL.lockItem).toMatch(/FROM library_items .* FOR UPDATE/);
    expect(DECIDE_SQL.lockItem).toMatch(/FROM library_items .* FOR UPDATE/);
    expect(PULL_SQL.earlier).toMatch(/status = 'approved'/);
  });

  it('an item with only one version: nothing is live after the pull', async () => {
    world({ only: true });
    const out = await pull();
    expect(out).toMatchObject({ liveVersionId: null, replacement: null, outcome: 'no_earlier' });
    expect(live()).toBeNull();
  });

  it('an older version that is not live is pulled: the live version stays, nothing else changes', async () => {
    const out = await pull({ versionId: V1, sha256: SHA1 });
    expect(out).toMatchObject({ liveVersionId: V2, replacement: null, outcome: 'not_live' });
    expect(live()).toBe(V2); expect(statusOf(V1)).toBe('pulled');
    expect(pullState.calls).not.toContain('setLive'); expect(pullState.calls).not.toContain('savepoint');
  });

  it('a pulled earlier version is never made live again', async () => {
    world({ v1Status: 'pulled' });
    const out = await pull();
    expect(out).toMatchObject({ liveVersionId: null, outcome: 'no_earlier' });
  });

  it('C16: the Library approver pulls their OWN version: allowed, recorded, and nothing else goes live', async () => {
    const out = await pull({}, { linkedPeople: async () => group(ALI, SAM) });
    expect(out).toMatchObject({ status: 'pulled', liveVersionId: null, replacement: null, outcome: 'own_version' });
    expect(live()).toBeNull(); expect(pullState.events).toHaveLength(1);
  });

  it('D2: the earlier version was submitted by someone in the approver\'s group: nothing goes live', async () => {
    const out = await pull({}, { linkedPeople: async () => group(ALI, DANA) });
    expect(out).toMatchObject({ liveVersionId: null, outcome: 'own_replacement' });
  });

  it('D2: an unclear lookup still pulls, makes nothing live, and alerts without an email or the reason', async () => {
    const out = await pull({}, { linkedPeople: async () => unclear });
    expect(out).toMatchObject({ status: 'pulled', liveVersionId: null, outcome: 'lookup_unclear' });
    expect(logs).toHaveLength(1);
    expect(JSON.parse(logs[0])).toMatchObject({ event: 'library_pull_identity_unclear', error_class: 'IdentityUnclear',
      context: { reason: 'missing_record', link: 'leads.by_id', record_id: '42' } });
    expect(logs.join('\n')).not.toMatch(/@|customer notes/);
  });

  it('D2: the lookup runs in a savepoint; when it throws, only the savepoint is rolled back and the pull still succeeds', async () => {
    const out = await pull({}, { linkedPeople: async () => { throw Object.assign(new Error('relation "x" does not exist'), { parent: { code: '42P01' } }); } });
    expect(out).toMatchObject({ status: 'pulled', liveVersionId: null, outcome: 'lookup_unclear' });
    expect(pullState.savepoints).toBe(1);
    expect(statusOf(V2)).toBe('pulled'); expect(pullState.events).toHaveLength(1);
    expect(JSON.parse(logs[0]).context).toMatchObject({ link: 'pull_savepoint', sql_code: '42P01' });
  });

  it('the lookup is given the savepoint, and the savepoint is rolled back even when the lookup is clear (it only reads)', async () => {
    const seen: unknown[] = [];
    await pull({}, { linkedPeople: async (e, t) => { seen.push(t); return group(e); } });
    expect(seen).toEqual([{ id: 'savepoint' }]);
  });

  it('an email in the group is compared ignoring case and spaces', async () => {
    const out = await pull({}, { linkedPeople: async () => group(' ALI@example.test', ' Sam.Sender@EXAMPLE.test ') });
    expect(out.outcome).toBe('own_version');
  });
});

describe('pullVersion: repeats, races and failures', () => {
  it('the same pull again (same key, hash and reason) is a replay: the first result, no second event', async () => {
    const first = await pull();
    const again = await pull();
    expect(again).toEqual({ ...first, replayed: true });
    expect(pullState.events).toHaveLength(1);
  });

  it('a second pull with another key (two approvers, or two clicks that waited) is 409 NotPullable and writes nothing', async () => {
    await pull();
    pullState.calls = [];
    await expect(pull({ pullKey: 'pull-key-0002' })).rejects.toMatchObject({ errorClass: 'NotPullable' });
    expect(pullWrites()).toEqual([]); expect(pullState.events).toHaveLength(1);
  });

  it('the same key with a different reason is 409 IdempotencyConflict', async () => {
    await pull();
    await expect(pull({ reason: 'Another reason' })).rejects.toMatchObject({ errorClass: 'IdempotencyConflict' });
    expect(pullFingerprint(input())).not.toBe(pullFingerprint(input({ reason: 'Another reason' })));
  });

  it.each(['submitted', 'sent_back', 'rejected', 'withdrawn'])('a %s version cannot be pulled (409 NotPullable, nothing written)', async (status) => {
    world({ v2Status: status });
    await expect(pull()).rejects.toMatchObject({ errorClass: 'NotPullable' });
    expect(pullWrites()).toEqual([]);
  });

  it('the wrong hash is 409 ContentChanged and nothing changes', async () => {
    await expect(pull({ sha256: SHA3 })).rejects.toMatchObject({ errorClass: 'ContentChanged' });
    expect(pullWrites()).toEqual([]); expect(statusOf(V2)).toBe('approved'); expect(live()).toBe(V2);
  });

  it.each(['pull', 'setLive', 'event'])('a failure at %s rolls back everything, and the same pull afterwards succeeds once', async (failOn) => {
    pullState.failOn = failOn;
    await expect(pull()).rejects.toMatchObject({ name: 'SequelizeDatabaseError' });
    expect(statusOf(V2)).toBe('approved'); expect(live()).toBe(V2); expect(pullState.events).toEqual([]);
    pullState.failOn = null;
    expect((await pull()).outcome).toBe('restored');
    expect(pullState.events).toHaveLength(1);
  });

  it('the outcomes the route may send are exactly the ones the service makes', () => {
    expect([...PULL_OUTCOME_VALUES]).toEqual([...PULL_OUTCOMES]);
  });

  it('V3 is a number the tests never use as live: an unknown version id is 404', async () => {
    await expect(pull({ versionId: V3, sha256: SHA3 })).rejects.toMatchObject({ name: 'LibraryNotFound' });
  });
});
