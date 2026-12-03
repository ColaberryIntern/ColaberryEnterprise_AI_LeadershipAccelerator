import { LIBRARY_QUEUE_SQL, libraryQueueItems, NO_NAME, TRACK_SQL, trackShare } from '../libraryQueue';
import { buildEnvelope, sha256Hex } from '../libraryHash';

/**
 * LB2.5 (CC-20261201-hn2n): the Library approver's queue items and request panel (C3, C4, C8, C18). The database is a
 * recording stub; the SQL itself runs on Postgres in libraryDecide.integration.test.ts (CI).
 */
const ALI = { email: 'ali@example.test', isApprover: true };
const KES = { email: 'kes@example.test', isApprover: true };
const EMMA = { email: 'emma@example.test', isApprover: false };
const env = { BOARD_LIBRARY_APPROVERS: ALI.email } as NodeJS.ProcessEnv;
const V = '22222222-2222-4222-8222-222222222222', ITEM = '11111111-1111-4111-8111-111111111111', LIVE = '33333333-3333-4333-8333-333333333333';

let calls: string[];
const stub = (rows: unknown[]) => ({ query: async (sql: string) => { calls.push(sql); return rows; } }) as never;
const names = async () => (e: unknown) => (e === 'sam@example.test' ? 'Sam Sender' : undefined);
beforeEach(() => { calls = []; });

const QROW = { id: V, item_id: ITEM, type: 'skill', name: 'Deploy notes', submitter_email: 'sam@example.test', created_at: '2026-12-02T15:00:00.000Z',
  is_update: false, warnings: '2' };

describe('libraryQueueItems', () => {
  it('the Library approver gets every waiting share with the sender\'s name and no email', async () => {
    const items = await libraryQueueItems(ALI, { db: stub([QROW, { ...QROW, id: LIVE, submitter_email: 'nobody@example.test', is_update: true, warnings: 0 }]), names, env, ready: () => true });
    expect(calls).toEqual([LIBRARY_QUEUE_SQL]);
    expect(items[0]).toEqual({ kind: 'library', id: V, title: 'Deploy notes', from: 'Sam Sender', fromName: 'Sam Sender', context: 'Library skill, new',
      waitingSince: '2026-12-02T15:00:00.000Z', decide: `/library/shares/${V}/decide`, library: { itemId: ITEM, type: 'skill', update: false, warnings: 2 } });
    expect(items[1]).toMatchObject({ from: NO_NAME, context: 'Library skill, an update', library: { update: true, warnings: 0 } });
    expect(items[1]).not.toHaveProperty('fromName');
    expect(JSON.stringify(items)).not.toMatch(/@/);
  });
  it.each([['Kes', KES], ['an employee', EMMA]])('%s gets none, and nothing is read', async (_n, who) => {
    expect(await libraryQueueItems(who, { db: stub([QROW]), names, env, ready: () => true })).toEqual([]);
    expect(calls).toEqual([]);
  });
  it('a name lookup that fails still returns the shares, without names, and logs no email', async () => {
    const lines: string[] = [];
    const items = await libraryQueueItems(ALI, { db: stub([QROW]), names: async () => { throw new TypeError('boom sam@example.test'); }, env, ready: () => true, log: (l) => lines.push(l) });
    expect(items).toHaveLength(1);
    expect(items[0].from).toBe(NO_NAME);
    expect(JSON.parse(lines[0])).toMatchObject({ event: 'library_queue_names_failed', error_class: 'TypeError' });
    expect(lines.join('')).not.toMatch(/@/);
  });
  it('a Library that is not ready throws (boardQueue logs it and loads everything else), before any query', async () => {
    await expect(libraryQueueItems(ALI, { db: stub([QROW]), names, env, ready: () => false })).rejects.toMatchObject({ name: 'LibraryUnavailable' });
    expect(calls).toEqual([]);
  });
  it('the query asks for waiting (submitted) shares only, and nothing else narrows or widens it', () => {
    // The real filtering is proved on Postgres (libraryDecide.integration: a share in every status, only the waiting one listed).
    const where = LIBRARY_QUEUE_SQL.replace(/\s+/g, ' ').match(/WHERE (.*?) ORDER BY/);
    expect(where && where[1]).toBe("v.status = 'submitted'");
  });
  it('no shares waiting is an empty list', async () => {
    expect(await libraryQueueItems(ALI, { db: stub([]), names, env, ready: () => true })).toEqual([]);
  });
});

const share = { type: 'skill' as const, name: 'Deploy notes', fields: { description: 'How we deploy' }, files: [{ path: 'SKILL.md', text: 'step one' }] };
const live = { ...share, fields: { description: 'How we used to deploy' }, files: [{ path: 'SKILL.md', text: 'old step' }] };
const TROW = { id: V, item_id: ITEM, type: 'skill', envelope: buildEnvelope(share), sha256: sha256Hex(buildEnvelope(share)),
  check_result: { blocked: false, findings: [{ file: 'SKILL.md', line: 1, rule: 'email', level: 'warn' }] }, status: 'submitted',
  submitter_email: 'sam@example.test', created_at: '2026-12-02T15:00:00.000Z', version_number: null, approved_audience: null, decided_at: null,
  decision_note: null, live_version_id: null, live_envelope: null, live_sha256: null, live_number: null, live_audience: null };

describe('trackShare (the request panel, C18)', () => {
  it.each([['Kes', KES], ['an employee', EMMA], ['the sender', { email: 'sam@example.test', isApprover: false }]])(
    '%s gets the same NotFound as a missing id, before any query', async (_n, who) => {
      await expect(trackShare(who, V, { db: stub([TROW]), names, env })).rejects.toMatchObject({ name: 'LibraryNotFound' });
      expect(calls).toEqual([]);
    });
  it('a missing or malformed id is NotFound for the Library approver too', async () => {
    await expect(trackShare(ALI, V, { db: stub([]), names, env })).rejects.toMatchObject({ name: 'LibraryNotFound' });
    await expect(trackShare(ALI, 'nope', { db: stub([TROW]), names, env })).rejects.toMatchObject({ name: 'LibraryNotFound' });
    expect(calls).toEqual([TRACK_SQL]);
  });
  it('a new item: every field and file, the check result, no live version, and the audience starts at employees', async () => {
    const t = await trackShare(ALI, V, { db: stub([TROW]), names, env });
    expect(t).toMatchObject({ kind: 'library', id: V, itemId: ITEM, name: 'Deploy notes', status: 'submitted', fields: share.fields, files: share.files,
      check: TROW.check_result, fromName: 'Sam Sender', update: false, expectedLiveVersionId: null, audienceDefault: 'employees', live: null, note: null });
    expect(t.sha256).toBe(TROW.sha256);
    expect(JSON.stringify(t)).not.toMatch(/@/);
  });
  it('an update: the live version\'s fields and files, its id to send back (C4), and its audience as the start (C8)', async () => {
    const t = await trackShare(ALI, V, { db: stub([{ ...TROW, live_version_id: LIVE, live_envelope: buildEnvelope(live), live_sha256: 'b'.repeat(64),
      live_number: 3, live_audience: 'employees_and_interns' }]), names, env });
    expect(t).toMatchObject({ update: true, expectedLiveVersionId: LIVE, audienceDefault: 'employees_and_interns',
      live: { versionId: LIVE, versionNumber: 3, audience: 'employees_and_interns', sha256: 'b'.repeat(64), fields: live.fields, files: live.files } });
  });
  // SYNAPSE Tool Standard gap 6 (2026-12-03, Ali's decision): an update starts from the LIVE version's audience, whichever it
  // is, never from the new-item default. Pinned for both audiences so a change to the default cannot pass unnoticed.
  it.each(['employees', 'employees_and_interns'] as const)('gap 6: an update whose live audience is %s starts there', async (aud) => {
    const t = await trackShare(ALI, V, { db: stub([{ ...TROW, live_version_id: LIVE, live_envelope: buildEnvelope(live), live_sha256: 'b'.repeat(64),
      live_number: 2, live_audience: aud }]), names, env });
    expect([t.update, t.audienceDefault, t.live?.audience]).toEqual([true, aud, aud]);
  });
  it.each([['sent_back', 'Add an example'], ['rejected', 'Not for us'], ['approved', null], ['withdrawn', null]])(
    'status %s shows the note only when it was sent back or rejected', async (status, note) => {
      const t = await trackShare(ALI, V, { db: stub([{ ...TROW, status, decision_note: note ?? 'kept from everyone' }]), names, env });
      expect(t.note).toBe(note);
    });
});
