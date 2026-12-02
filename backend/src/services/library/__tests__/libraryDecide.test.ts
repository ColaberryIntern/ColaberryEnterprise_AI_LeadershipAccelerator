import { decideShare, fingerprint, invalidDecision, isLibraryApprover, type DecideInput } from '../libraryDecide';
import type { LinkedPeople } from '../libraryPeople';
import { fakeDecideDb, resetDecideDb, state, writes } from './fixtures/fakeDecideDb';

/**
 * LB2.5 (CC-20261201-hn2n): libraryDecide's rules, on an in-memory database that rolls back like Postgres
 * (fixtures/fakeDecideDb.ts). The real locks, triggers and unique index are proved in libraryDecide.integration.test.ts (CI).
 */
const ALI = 'ali@example.test', KES = 'kes@example.test', SENDER = 'sam.sender@example.test';
const ITEM = '11111111-1111-4111-8111-111111111111', V = '22222222-2222-4222-8222-222222222222', LIVE = '33333333-3333-4333-8333-333333333333';
const OTHER_ITEM = '44444444-4444-4444-8444-444444444444';
const SHA = 'a'.repeat(64);
const db = fakeDecideDb as never;

const groupOf = (groups: Record<string, string[]>) => async (email: string): Promise<LinkedPeople> =>
  ({ clear: true, emails: groups[email] ?? [email], records: { enrollment: [], admin: [], lead: [], identity: [], member: [], person: [], outside: [] } });
const unclearFor = (who: string) => async (email: string): Promise<LinkedPeople> => (email === who
  ? { clear: false, reason: 'missing_record', detail: { link: 'leads.by_id', recordKind: 'lead', recordId: '42' } }
  : groupOf({})(email));

let log: string[];
const input = (o: Partial<DecideInput> = {}): DecideInput => ({ decider: { email: ALI, isApprover: true }, libraryApprovers: [ALI], versionId: V,
  decision: 'approve', decisionKey: 'decide-key-1', sha256: SHA, expectedLiveVersionId: null, audience: 'employees', ...o });
const run = (o: Partial<DecideInput> = {}, lookup = groupOf({})) => decideShare(input(o), { db, linkedPeople: lookup, log: (l) => log.push(l) });

beforeEach(() => {
  resetDecideDb(); log = [];
  state.items = [{ id: ITEM, type: 'prompt', name: 'Weekly summary', live_version_id: null }];
  state.versions = [{ id: V, item_id: ITEM, sha256: SHA, status: 'submitted', submitter_email: SENDER, version_number: null, approved_audience: null,
    decision_note: null, decided_by_email: null }];
});

describe('who may decide (Q3 = B, C10)', () => {
  it('the Library approver is on both lists; Kes (board approver only) and a listed non-approver are not', () => {
    expect(isLibraryApprover({ email: ' ALI@example.test ', isApprover: true }, [ALI])).toBe(true);
    expect(isLibraryApprover({ email: KES, isApprover: true }, [ALI])).toBe(false);
    expect(isLibraryApprover({ email: ALI, isApprover: false }, [ALI])).toBe(false);
  });
  it.each([
    ['Kes', { email: KES, isApprover: true }],
    ['an employee', { email: 'emma@example.test', isApprover: false }],
    ['the sender', { email: SENDER, isApprover: false }],
  ])('%s gets NotAllowed before any query, for every decision', async (_n, decider) => {
    for (const d of [{ decision: 'approve' as const }, { decision: 'send_back' as const, audience: null, note: 'x' }, { decision: 'reject' as const, audience: null, note: 'y' }]) {
      await expect(run({ decider, ...d })).rejects.toMatchObject({ errorClass: 'NotAllowed' });
    }
    expect(state.calls).toEqual([]);
  });
});

describe('input (400 before anything else)', () => {
  it.each([
    [{ decision: 'publish' as never }, 'decision is not valid'],
    [{ decisionKey: 'short' }, 'decision key is not valid'],
    [{ sha256: 'A'.repeat(64) }, 'sha256 is not valid'],
    [{ expectedLiveVersionId: 'not-an-id' }, 'expected live version is not valid'],
    [{ audience: null }, 'approve needs the audience the approver confirmed'],
    [{ audience: 'everyone' as never }, 'approve needs the audience the approver confirmed'],
    [{ note: 'nice' }, 'approve takes no note'],
    [{ decision: 'send_back' as const, audience: null, note: '   ' }, 'send back needs a note'],
    [{ decision: 'reject' as const, audience: null }, 'reject needs a reason'],
    [{ decision: 'reject' as const, audience: 'employees' as const, note: 'no' }, 'only approve takes an audience'],
    [{ decision: 'reject' as const, audience: null, note: 'x'.repeat(2001) }, 'the note is too long'],
  ])('case %#: refused as Invalid', async (o, why) => {
    expect(invalidDecision(input(o))).toBe(why);
    await expect(run(o)).rejects.toMatchObject({ name: 'LibraryInvalid' });
    expect(state.calls).toEqual([]);
  });
  it('a note of exactly the limit is accepted', () => { expect(invalidDecision(input({ decision: 'reject', audience: null, note: 'x'.repeat(2000) }))).toBe(''); });
});

describe('approve, send back and reject', () => {
  it('approve a new item: version 1, live, the confirmed audience, one event; the item is locked before the version', async () => {
    const out = await run({ audience: 'employees_and_interns' });
    expect(out).toEqual({ versionId: V, itemId: ITEM, status: 'approved', versionNumber: 1, liveVersionId: V, audience: 'employees_and_interns', replayed: false });
    expect(state.calls).toEqual(['set', 'set', 'head', 'lockItem', 'lockVersion', 'nameTaken', 'nextNumber', 'approve', 'makeLive', 'event']);
    expect(state.items[0].live_version_id).toBe(V);
    expect(state.events).toEqual([expect.objectContaining({ kind: 'approved', actor_email: ALI,
      detail: expect.objectContaining({ decisionKey: 'decide-key-1', audience: 'employees_and_interns', versionNumber: 1, previousLiveVersionId: null }) })]);
  });
  it('approve an update: the next number, compared against the live version the approver read', async () => {
    state.items[0].live_version_id = LIVE;
    state.versions.push({ id: LIVE, item_id: ITEM, sha256: 'b'.repeat(64), status: 'approved', submitter_email: 'x@example.test', version_number: 4,
      approved_audience: 'employees', decision_note: null, decided_by_email: ALI });
    const out = await run({ expectedLiveVersionId: LIVE });
    expect(out).toMatchObject({ versionNumber: 5, liveVersionId: V, status: 'approved' });
    expect(state.events[0].detail.previousLiveVersionId).toBe(LIVE);
  });
  it.each([['send_back', 'sent_back'], ['reject', 'rejected']] as const)('%s keeps the note on the version and records one event without it', async (decision, status) => {
    const out = await run({ decision, audience: null, note: '  Add an example  ' });
    expect(out).toMatchObject({ status, liveVersionId: null, versionNumber: null, audience: null });
    expect(state.versions[0]).toMatchObject({ status, decision_note: 'Add an example' });
    expect(state.events).toEqual([expect.objectContaining({ kind: status, detail: expect.objectContaining({ noteLength: 14 }) })]);
    expect(JSON.stringify(state.events)).not.toContain('Add an example');
    expect(state.items[0].live_version_id).toBeNull();
  });
});

describe('refusals change nothing', () => {
  it('the wrong hash is 409 ContentChanged and nothing is written', async () => {
    await expect(run({ sha256: 'c'.repeat(64) })).rejects.toMatchObject({ errorClass: 'ContentChanged' });
    expect(writes()).toEqual([]);
    expect(state.versions[0].status).toBe('submitted');
  });
  it('another version went live since the approver read it: 409 LiveVersionChanged', async () => {
    state.items[0].live_version_id = LIVE;
    await expect(run({ expectedLiveVersionId: null })).rejects.toMatchObject({ errorClass: 'LiveVersionChanged' });
    state.items[0].live_version_id = null;
    await expect(run({ expectedLiveVersionId: LIVE })).rejects.toMatchObject({ errorClass: 'LiveVersionChanged' });
    expect(writes()).toEqual([]);
  });
  it('a name another item already lists is 409 NameTaken (C1)', async () => {
    state.items.push({ id: OTHER_ITEM, type: 'prompt', name: 'WEEKLY SUMMARY', live_version_id: LIVE });
    await expect(run()).rejects.toMatchObject({ errorClass: 'NameTaken' });
    expect(writes()).toEqual([]);
  });
  it('a missing or malformed version is NotFound', async () => {
    await expect(run({ versionId: '99999999-9999-4999-8999-999999999999' })).rejects.toMatchObject({ name: 'LibraryNotFound' });
    await expect(run({ versionId: 'nope' })).rejects.toMatchObject({ name: 'LibraryNotFound' });
  });
  it('an error part way through the writes rolls every write back', async () => {
    state.failOn = 'event';
    await expect(run()).rejects.toMatchObject({ name: 'SequelizeDatabaseError' });
    expect(state.versions[0]).toMatchObject({ status: 'submitted', version_number: null, approved_audience: null });
    expect(state.items[0].live_version_id).toBeNull();
    expect(state.events).toEqual([]);
  });
});

describe('own shares and unclear identities (C15, D1)', () => {
  it('the approver\'s own share, by the same email: 409 OwnShare for every decision', async () => {
    state.versions[0].submitter_email = ALI;
    for (const o of [{}, { decision: 'send_back' as const, audience: null, note: 'n' }, { decision: 'reject' as const, audience: null, note: 'r' }]) {
      await expect(run(o)).rejects.toMatchObject({ errorClass: 'OwnShare' });
    }
    expect(writes()).toEqual([]);
  });
  it('a share sent from a linked email: OwnShare, whichever side holds the link', async () => {
    await expect(run({}, groupOf({ [ALI]: [ALI, SENDER] }))).rejects.toMatchObject({ errorClass: 'OwnShare' });
    await expect(run({}, groupOf({ [SENDER]: [SENDER, ALI] }))).rejects.toMatchObject({ errorClass: 'OwnShare' });
    await expect(run({}, groupOf({ [ALI]: [ALI, 'third@example.test'], [SENDER]: [SENDER, 'third@example.test'] }))).rejects.toMatchObject({ errorClass: 'OwnShare' });
    expect(writes()).toEqual([]);
  });
  it.each([['decider', ALI], ['submitter', SENDER]])('the %s\'s lookup is unclear: IdentityUnclear, nothing changes, an alert without an email', async (side, who) => {
    for (const o of [{}, { decision: 'send_back' as const, audience: null, note: 'n' }, { decision: 'reject' as const, audience: null, note: 'r' }]) {
      const err = await run(o, unclearFor(who)).catch((e) => e);
      expect(err).toMatchObject({ errorClass: 'IdentityUnclear' });
      expect(err.message).toMatch(/Nothing was changed/);
    }
    expect(writes()).toEqual([]);
    const alert = JSON.parse(log[0]);
    expect(alert).toMatchObject({ event: 'library_decision_identity_unclear', error_class: 'IdentityUnclear',
      context: { side, reason: 'missing_record', link: 'leads.by_id', record_kind: 'lead', record_id: '42', version_id: V } });
    for (const l of log) expect(l).not.toMatch(/@/);
  });
  it('an id holding an address is never logged', async () => {
    const lookup = async (email: string): Promise<LinkedPeople> => (email === SENDER
      ? { clear: false, reason: 'missing_record', detail: { link: 'leads.by_id', recordKind: 'lead', recordId: 'typed.in@example.test' } } : groupOf({})(email));
    await expect(run({}, lookup)).rejects.toMatchObject({ errorClass: 'IdentityUnclear' });
    expect(JSON.parse(log[0]).context.record_id).toBeNull();
    expect(log.join('')).not.toMatch(/@/);
  });
  it('a submitter with no links is a clear group of one, so the share can be decided', async () => {
    await expect(run()).resolves.toMatchObject({ status: 'approved' });
  });
});

describe('repeating a decision (idempotency)', () => {
  it('the same key and content returns the first result and writes nothing more; one version live, one record', async () => {
    const first = await run();
    state.calls = [];
    expect(await run()).toEqual({ ...first, replayed: true });
    expect(writes()).toEqual([]);
    expect(state.events).toHaveLength(1);
    expect(state.versions[0].version_number).toBe(1);
  });
  it('the same key with a different decision is IdempotencyConflict; a new key on a decided share is NotWaiting', async () => {
    await run({ decision: 'send_back', audience: null, note: 'Add a title' });
    await expect(run({ decision: 'send_back', audience: null, note: 'Something else' })).rejects.toMatchObject({ errorClass: 'IdempotencyConflict' });
    await expect(run({ decisionKey: 'decide-key-2' })).rejects.toMatchObject({ errorClass: 'NotWaiting' });
    expect(state.events).toHaveLength(1);
  });
  it('a replay by a different decider is NotWaiting (keys belong to their decider)', async () => {
    await run();
    await expect(decideShare(input({ decider: { email: 'second@example.test', isApprover: true }, libraryApprovers: [ALI, 'second@example.test'] }),
      { db, linkedPeople: groupOf({}), log: () => undefined })).rejects.toMatchObject({ errorClass: 'NotWaiting' });
  });
  it('the fingerprint covers the decision, hash, expected live version, audience and trimmed note', () => {
    const base = fingerprint(input());
    expect(fingerprint(input({ audience: 'employees_and_interns' }))).not.toBe(base);
    expect(fingerprint(input({ sha256: 'b'.repeat(64) }))).not.toBe(base);
    expect(fingerprint(input({ expectedLiveVersionId: LIVE }))).not.toBe(base);
    expect(fingerprint(input({ decision: 'reject', audience: null, note: ' x ' }))).toBe(fingerprint(input({ decision: 'reject', audience: null, note: 'x' })));
  });
});
