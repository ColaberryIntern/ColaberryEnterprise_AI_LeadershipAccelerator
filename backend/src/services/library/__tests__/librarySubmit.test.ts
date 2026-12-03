jest.mock('../../../config/database', () => ({ sequelize: { query: jest.fn(), transaction: jest.fn() } }));
import { buildEnvelope, sha256Hex } from '../libraryHash';
import { centralDay, clashSql, COUNT_SQL, DAILY_SHARE_LIMIT, inTransaction, KEY_SQL, NAME_CHANGED, NAME_TAKEN, sharesToday, submitLibraryShare } from '../librarySubmit';

/**
 * LB2.4 (CC-20261201-hn2n): the submit flow's decisions and their ORDER, against a recording fake database. The real
 * Postgres behavior (six at once, the lock, a retry after a timeout, daylight-saving rows, a database error) is proven in
 * librarySubmit.integration.test.ts, which runs on CI only.
 */
const PROMPT = { type: 'prompt' as const, name: 'Weekly summary',
  fields: { description: 'Summarize the week', expectedOutput: 'A short list', example: 'Five bullets', whyYouUseIt: 'Saves time' },
  files: [{ path: 'prompt.md', text: 'Summarize my week in five bullets.' }] };
const SHA = sha256Hex(buildEnvelope(PROMPT));
const ITEM = '11111111-1111-4111-8111-111111111111';
const base = { email: 'Sam.Sender@Example.test', audiences: ['employees', 'employees_and_interns'] as const, idempotencyKey: 'key-00000001', share: PROMPT };

type Row = Record<string, unknown>;
/** Answers each statement by its text; `answers` overrides by a distinctive fragment. Records every statement in order. */
function fakeDb(answers: { key?: Row | null; count?: number; visible?: boolean; itemName?: string; clash?: boolean } = {}) {
  const steps: string[] = [];
  const calls: Array<{ sql: string; options: any }> = [];
  const T = { id: 'outer' };
  const db: any = {
    query: jest.fn(async (sql: string, options: any = {}) => {
      calls.push({ sql, options });
      if (sql.startsWith('SET LOCAL')) { steps.push('timeout'); return []; }
      if (sql.includes('pg_advisory_xact_lock')) { steps.push('lock'); return []; }
      if (sql === KEY_SQL) { steps.push('key'); return answers.key ? [answers.key] : []; }
      if (sql === COUNT_SQL) { steps.push('limit'); return [{ n: String(answers.count ?? 0) }]; }
      if (sql.includes('lower(i.name) = lower(:name)')) { steps.push('clash'); return answers.clash ? [{ id: 'other-item' }] : []; }
      if (sql.includes('LEFT JOIN library_versions')) { steps.push('visible'); return answers.visible ? [{ id: ITEM, name: answers.itemName ?? PROMPT.name }] : []; }
      if (sql.includes('FROM library_versions WHERE submitter_email = :submitter')) { steps.push('store-key'); return []; }
      if (sql.includes('FROM library_items WHERE id = :id FOR UPDATE')) { steps.push('item-lock'); return [{ id: ITEM, type: 'prompt' }]; }
      if (sql.includes('INSERT INTO library_items')) { steps.push('insert-item'); return [{ id: ITEM }]; }
      if (sql.includes('INSERT INTO library_versions')) { steps.push('insert-version'); return [{ id: 'v-new', status: 'submitted' }]; }
      if (sql.includes('INSERT INTO library_events')) { steps.push('insert-event'); return []; }
      throw new Error('unexpected SQL: ' + sql.slice(0, 60));
    }),
    transaction: jest.fn(async (a: any, b?: any) => (typeof a === 'function' ? a(T) : b({ id: 'savepoint', parent: a.transaction }))),
  };
  return { db, steps, calls, T };
}
const NOW = () => new Date('2026-12-02T15:00:00.000Z');

describe('centralDay: the day the limit counts, in America/Chicago', () => {
  const hours = (d: { start: Date; end: Date }) => (d.end.getTime() - d.start.getTime()) / 3_600_000;
  test('an ordinary winter day starts at 06:00 UTC and lasts 24 hours', () => {
    const d = centralDay(new Date('2026-12-02T03:00:00.000Z')); // 9 PM on Dec 1 in Chicago
    expect(d.start.toISOString()).toBe('2026-12-01T06:00:00.000Z');
    expect(d.end.toISOString()).toBe('2026-12-02T06:00:00.000Z');
  });
  test('the spring-forward day (2026-03-08) is 23 hours long', () => {
    const d = centralDay(new Date('2026-03-08T12:00:00.000Z'));
    expect(d.start.toISOString()).toBe('2026-03-08T06:00:00.000Z');
    expect(d.end.toISOString()).toBe('2026-03-09T05:00:00.000Z');
    expect(hours(d)).toBe(23);
  });
  test('the fall-back day (2026-11-01) is 25 hours long, and 1:30 AM twice is the same day', () => {
    const d = centralDay(new Date('2026-11-01T12:00:00.000Z'));
    expect(d.start.toISOString()).toBe('2026-11-01T05:00:00.000Z');
    expect(d.end.toISOString()).toBe('2026-11-02T06:00:00.000Z');
    expect(hours(d)).toBe(25);
    expect(centralDay(new Date('2026-11-01T06:30:00.000Z'))).toEqual(d); // 1:30 AM CDT
    expect(centralDay(new Date('2026-11-01T07:30:00.000Z'))).toEqual(d); // 1:30 AM CST
  });
  test('one millisecond either side of Central midnight, across a year boundary', () => {
    expect(centralDay(new Date('2027-01-01T05:59:59.999Z')).start.toISOString()).toBe('2026-12-31T06:00:00.000Z');
    expect(centralDay(new Date('2027-01-01T06:00:00.000Z')).start.toISOString()).toBe('2027-01-01T06:00:00.000Z');
  });
});

describe('submitLibraryShare', () => {
  test('happy path: check, lock, key, limit, then the insert, all in one transaction', async () => {
    const { db, steps, calls, T } = fakeDb({ count: 2 });
    const out = await submitLibraryShare(base, { db, now: NOW });
    expect(steps).toEqual(['timeout', 'timeout', 'lock', 'key', 'limit', 'clash', 'store-key', 'insert-item', 'insert-version', 'insert-event']);
    expect(out).toMatchObject({ itemId: ITEM, versionId: 'v-new', sha256: SHA, replayed: false, sharesToday: 3, resetsAt: '2026-12-03T06:00:00.000Z' });
    // The lock and the key are for the lower-cased sign-in email; every statement ran in our transaction or its savepoint.
    expect(calls.find((c) => c.sql.includes('pg_advisory'))!.options.replacements.lockKey).toBe('library_submit:sam.sender@example.test');
    for (const c of calls) expect(c.options.transaction === T || c.options.transaction?.parent === T).toBe(true);
  });

  test('the server runs its own check whatever the board says: a secret is refused and nothing touches the database', async () => {
    const { db, steps } = fakeDb();
    const bad = { ...PROMPT, files: [{ path: 'prompt.md', text: `Use token: "ghp_${'a'.repeat(36)}"` }] };
    await expect(submitLibraryShare({ ...base, share: bad }, { db, now: NOW })).rejects.toMatchObject({ errorClass: 'ShareBlocked',
      detail: { findings: expect.arrayContaining([expect.objectContaining({ rule: 'secret_github_token', level: 'block' })]) } });
    expect(steps).toEqual([]);
  });

  test('the stored check result is the server\'s own, not a result the board sent', async () => {
    const { db, calls } = fakeDb();
    await submitLibraryShare({ ...base, share: PROMPT, boardCheck: { blocked: true, findings: [{ rule: 'made_up' }] } } as any, { db, now: NOW });
    const insert = calls.find((c) => c.sql.includes('INSERT INTO library_versions'))!;
    expect(JSON.parse(insert.options.replacements.check)).toEqual({ blocked: false, findings: [] });
  });

  test(`the ${DAILY_SHARE_LIMIT + 1}th share in a Central day is a DailyLimit refusal and nothing is inserted`, async () => {
    const { db, steps, calls } = fakeDb({ count: DAILY_SHARE_LIMIT });
    await expect(submitLibraryShare(base, { db, now: NOW })).rejects.toMatchObject({ errorClass: 'DailyLimit', detail: { limit: 5, resetsAt: '2026-12-03T06:00:00.000Z' } });
    expect(steps).toEqual(['timeout', 'timeout', 'lock', 'key', 'limit']);
    const count = calls.find((c) => c.sql === COUNT_SQL)!.options.replacements;
    expect([count.start.toISOString(), count.end.toISOString()]).toEqual(['2026-12-02T06:00:00.000Z', '2026-12-03T06:00:00.000Z']);
  });

  test('a retry of an accepted share is found BEFORE the limit and is answered even when the limit is used up', async () => {
    const { db, steps } = fakeDb({ key: { id: 'v1', item_id: ITEM, sha256: SHA, status: 'submitted' }, count: DAILY_SHARE_LIMIT });
    const out = await submitLibraryShare(base, { db, now: NOW });
    expect(out).toMatchObject({ versionId: 'v1', replayed: true, sharesToday: DAILY_SHARE_LIMIT });
    expect(steps).toEqual(['timeout', 'timeout', 'lock', 'key', 'limit']); // counted for the answer, never applied, nothing inserted
  });

  test('the same key with different form text (same files) is 409 IdempotencyConflict, before the limit (C9)', async () => {
    const { db, steps } = fakeDb({ key: { id: 'v1', item_id: ITEM, sha256: SHA, status: 'submitted' } });
    const changed = { ...PROMPT, fields: { ...PROMPT.fields, description: 'Something else' } };
    await expect(submitLibraryShare({ ...base, share: changed }, { db, now: NOW })).rejects.toMatchObject({ name: 'LibraryConflict', errorClass: 'IdempotencyConflict' });
    expect(steps).toEqual(['timeout', 'timeout', 'lock', 'key']);
  });

  test('an itemId the person can see becomes a new version of that item (C5); the visibility query uses the live audience', async () => {
    const { db, steps, calls } = fakeDb({ visible: true });
    const out = await submitLibraryShare({ ...base, itemId: ITEM }, { db, now: NOW });
    expect(out.itemId).toBe(ITEM);
    expect(steps).toEqual(['timeout', 'timeout', 'lock', 'key', 'limit', 'visible', 'store-key', 'item-lock', 'insert-version', 'insert-event']);
    const v = calls.find((c) => c.sql.includes('LEFT JOIN library_versions'))!;
    expect(v.sql).toContain('v.id = i.live_version_id');
    expect(v.sql).toContain("v.status = 'approved'");
    expect(v.options.replacements).toMatchObject({ itemId: ITEM, me: 'sam.sender@example.test', libraryAudiences: ['employees', 'employees_and_interns'] });
  });

  test('an itemId the person cannot see is the normal NotFound, and nothing is inserted', async () => {
    const { db, steps } = fakeDb({ visible: false });
    await expect(submitLibraryShare({ ...base, audiences: ['employees_and_interns'], itemId: ITEM }, { db, now: NOW })).rejects.toMatchObject({ name: 'LibraryNotFound' });
    expect(steps).toEqual(['timeout', 'timeout', 'lock', 'key', 'limit', 'visible']);
  });

  test('a person who may see nothing can still only name their own items: the filter is FALSE', async () => {
    const { db, calls } = fakeDb({ visible: false });
    await expect(submitLibraryShare({ ...base, audiences: [], itemId: ITEM }, { db, now: NOW })).rejects.toMatchObject({ name: 'LibraryNotFound' });
    expect(calls.find((c) => c.sql.includes('LEFT JOIN'))!.sql).toContain('(i.owner_email = :me OR (FALSE))');
  });

  test('a database error rolls back: it is thrown unchanged to the route', async () => {
    const { db } = fakeDb();
    const err = Object.assign(new Error('boom'), { name: 'SequelizeDatabaseError', parent: { code: '57014' } });
    db.query.mockImplementationOnce(async () => { throw err; });
    await expect(submitLibraryShare(base, { db, now: NOW })).rejects.toBe(err);
  });
});

describe('inTransaction and sharesToday', () => {
  test('inTransaction sends queries through the outer transaction and nests transactions as savepoints', async () => {
    const db: any = { query: jest.fn(async () => []), transaction: jest.fn(async (_o: any, fn: any) => fn('sp')) };
    const bound = inTransaction(db, 'outer' as any);
    await bound.query('SELECT 1', { type: 'SELECT' } as any);
    expect(db.query.mock.calls[0][1]).toEqual({ type: 'SELECT', transaction: 'outer' });
    expect(await (bound as any).transaction(async (t: unknown) => t)).toBe('sp');
    expect(db.transaction.mock.calls[0][0]).toEqual({ transaction: 'outer' });
  });
  test('sharesToday counts the lower-cased email in the Central day', async () => {
    const db: any = { query: jest.fn(async () => [{ n: '4' }]) };
    expect(await sharesToday(' Sam@X.test ', { db, now: NOW })).toEqual({ count: 4, resetsAt: '2026-12-03T06:00:00.000Z' });
    expect(db.query.mock.calls[0][1].replacements.me).toBe('sam@x.test');
  });
});

describe('the share contract runs before the database (tool-standard G1, G4)', () => {
  test.each([
    ['a missing required field', { ...PROMPT, fields: { description: 'Summarize the week' } }, 'FieldsMissing'],
    ['a prompt name with a line break', { ...PROMPT, name: 'Weekly\nsummary' }, 'NameInvalid'],
  ])('%s is refused and no transaction is opened', async (_what, share, errorClass) => {
    const { db, steps } = fakeDb();
    await expect(submitLibraryShare({ ...base, share: share as typeof PROMPT }, { db, now: NOW })).rejects.toMatchObject({ errorClass });
    expect(db.transaction).not.toHaveBeenCalled();
    expect(steps).toEqual([]);
  });
});


describe('names at send (tool-standard G2, G3)', () => {
  const inserts = (steps: string[]) => steps.filter((s) => s.startsWith('insert') || s === 'store-key');
  test('an update under a different name is 409 NameChanged and nothing is inserted', async () => {
    const { db, steps } = fakeDb({ visible: true, itemName: 'Monday summary' });
    await expect(submitLibraryShare({ ...base, itemId: ITEM }, { db, now: NOW })).rejects.toMatchObject({ errorClass: 'NameChanged', message: NAME_CHANGED });
    expect(inserts(steps)).toEqual([]);
  });
  test('an update under the item\'s exact name is never checked for a clash (it IS that item)', async () => {
    const { db, steps } = fakeDb({ visible: true, clash: true });
    await submitLibraryShare({ ...base, itemId: ITEM }, { db, now: NOW });
    expect(steps).not.toContain('clash');
  });
  test('the name is compared after trimming, the way it is stored', async () => {
    const { db } = fakeDb({ visible: true });
    await expect(submitLibraryShare({ ...base, itemId: ITEM, share: { ...PROMPT, name: '  Weekly summary ' } }, { db, now: NOW })).resolves.toBeDefined();
  });
  test('a new item whose name another person\'s visible item uses is 409 NameTaken and nothing is inserted', async () => {
    const { db, steps } = fakeDb({ clash: true });
    await expect(submitLibraryShare(base, { db, now: NOW })).rejects.toMatchObject({ errorClass: 'NameTaken', message: NAME_TAKEN });
    expect(inserts(steps)).toEqual([]);
  });
  test('the clash query carries the audience filter, the type, the trimmed name and excludes the sharer\'s own items', async () => {
    const { db, calls } = fakeDb();
    await submitLibraryShare({ ...base, share: { ...PROMPT, name: ' Weekly summary ' } }, { db, now: NOW });
    const q = calls.find((c) => c.sql.includes('lower(i.name) = lower(:name)'))!;
    expect(q.sql).toContain('i.owner_email <> :me');
    expect(q.options.replacements).toMatchObject({ type: 'prompt', name: 'Weekly summary', me: 'sam.sender@example.test' });
    expect(q.options.transaction).toEqual({ id: 'outer' });
  });
  test('clashSql embeds the filter it is given', () => {
    expect(clashSql('(FILTER_X)')).toContain('AND (FILTER_X) LIMIT 1');
  });
  test('a replay is answered from its key even when a clash exists now', async () => {
    const { db, steps } = fakeDb({ key: { id: 'v-1', item_id: ITEM, sha256: SHA, status: 'submitted' }, clash: true });
    await expect(submitLibraryShare(base, { db, now: NOW })).resolves.toMatchObject({ replayed: true, versionId: 'v-1' });
    expect(steps).not.toContain('clash');
  });
});
