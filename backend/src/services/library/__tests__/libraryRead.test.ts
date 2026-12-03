jest.mock('../../../config/database', () => ({ sequelize: { query: jest.fn(), transaction: jest.fn() } }));
jest.mock('../../board/boardPeople', () => ({ requesterNames: jest.fn(async () => () => undefined) }));
import { globalListSql, isLibraryId, itemSql, listGlobal, MY_SHARES_SQL, myShares, PAGE_SIZE, readItem, withdrawShare } from '../libraryRead';
import { buildEnvelope } from '../libraryHash';

/**
 * LB2.4 (CC-20261201-hn2n): the Library reads, against a recording fake database. What each query asks for (the live
 * version's audience inside WHERE, C8; the submitter only, C18), what each answer leaves out (emails, other people's
 * reasons), and that a person who may see nothing, or a malformed id, never reaches a query that reads content.
 */
const ITEM = '22222222-2222-4222-8222-222222222222';
const VERSION = '33333333-3333-4333-8333-333333333333';
const ALL = ['employees', 'employees_and_interns'] as const;
const INTERN = ['employees_and_interns'] as const;
const OTHER = 'olive.other@example.test';
const names = async () => (e: unknown) => (String(e).toLowerCase() === OTHER ? 'Olive Other' : undefined);

function fakeDb(answer: (sql: string, options: any) => unknown[]) {
  const calls: Array<{ sql: string; options: any }> = [];
  const db: any = {
    query: jest.fn(async (sql: string, options: any = {}) => { calls.push({ sql, options }); return answer(sql, options); }),
    transaction: jest.fn(async (fn: any) => fn({ id: 't' })),
  };
  return { db, calls };
}

describe('Global list and read: the live version\'s audience, inside the query (C8)', () => {
  test('both list and count queries filter on the live, approved version and its audience', () => {
    const { list, count } = globalListSql('(FILTER)', 'skill');
    for (const s of [list, count]) {
      expect(s).toContain('JOIN library_versions v ON v.id = i.live_version_id WHERE (FILTER) AND i.type = :type');
    }
    expect(list).toContain(`LIMIT ${PAGE_SIZE} OFFSET :offset`);
    expect(itemSql('(FILTER)')).toMatch(/WHERE i\.id::text = lower\(:id\) AND \(FILTER\)$/);
  });

  test('an intern\'s list binds only the intern audience, and no email reaches the answer', async () => {
    const env = buildEnvelope({ type: 'prompt', name: 'A', fields: { description: 'd' }, files: [] });
    const { db, calls } = fakeDb((sql) => (sql.startsWith('SELECT count') ? [{ n: '1' }] : [{ id: ITEM, type: 'prompt', name: 'A', description: 'd', version_id: VERSION,
      version_number: 1, approved_audience: 'employees_and_interns', submitter_email: OTHER, owner_email: OTHER, used_by: '3', envelope: env }]));
    const page = await listGlobal({ email: 'ivy@example.test', audiences: INTERN }, { page: 1 }, { db, names });
    for (const c of calls) {
      expect(c.sql).toContain("v.id = i.live_version_id AND v.status = 'approved' AND v.approved_audience IN (:libraryAudiences)");
      expect(c.options.replacements.libraryAudiences).toEqual(['employees_and_interns']);
    }
    expect(page).toMatchObject({ total: 1, pages: 1, page: 1, items: [{ id: ITEM, author: 'Olive Other', usedBy: 3, mine: false }] });
    expect(JSON.stringify(page)).not.toContain('@');
  });

  test('LB3.3: list and read both carry the approval date (the live version\'s decided_at, ISO), null when unset', async () => {
    expect(globalListSql('(F)', null).list).toContain('v.decided_at');
    expect(itemSql('(F)')).toContain('v.decided_at');
    const env = buildEnvelope({ type: 'prompt', name: 'A', fields: { description: 'd' }, files: [] });
    const row = { id: ITEM, type: 'prompt', name: 'A', description: 'd', version_id: VERSION, version_number: 1, sha256: 'f'.repeat(64),
      approved_audience: 'employees', submitter_email: OTHER, owner_email: OTHER, used_by: 0, envelope: env, decided_at: new Date('2026-12-02T15:04:05Z') };
    const list = fakeDb((sql) => (sql.startsWith('SELECT count') ? [{ n: '1' }] : [row]));
    expect((await listGlobal({ email: 'a@x.test', audiences: ALL }, {}, { db: list.db, names })).items[0].approvedAt).toBe('2026-12-02T15:04:05.000Z');
    expect((await readItem({ audiences: ALL }, ITEM, { db: fakeDb(() => [row]).db, names })).approvedAt).toBe('2026-12-02T15:04:05.000Z');
    expect((await readItem({ audiences: ALL }, ITEM, { db: fakeDb(() => [{ ...row, decided_at: null }]).db, names })).approvedAt).toBeNull();
  });

  test('first and last page: page 1 reads offset 0; a page past the end reads no rows; pages is at least 1', async () => {
    const { db, calls } = fakeDb((sql) => (sql.startsWith('SELECT count') ? [{ n: String(PAGE_SIZE + 1) }] : []));
    expect((await listGlobal({ email: 'a@x.test', audiences: ALL }, { page: 2 }, { db, names })).pages).toBe(2);
    expect(calls[1].options.replacements.offset).toBe(PAGE_SIZE);
    calls.length = 0;
    expect(await listGlobal({ email: 'a@x.test', audiences: ALL }, { page: 3 }, { db, names })).toMatchObject({ items: [], total: PAGE_SIZE + 1 });
    expect(calls.length).toBe(1); // only the count: no rows are read past the end
    calls.length = 0;
    const empty = fakeDb(() => [{ n: '0' }]);
    expect(await listGlobal({ email: 'a@x.test', audiences: ALL }, {}, { db: empty.db, names })).toMatchObject({ items: [], pages: 1, page: 1 });
  });

  test('someone who may see nothing gets FALSE in the WHERE clause: nothing is counted or read', async () => {
    const { db, calls } = fakeDb(() => [{ n: '0' }]);
    await listGlobal({ email: 'a@x.test', audiences: [] }, {}, { db, names });
    expect(calls.map((c) => c.sql.includes('WHERE (FALSE)'))).toEqual([true]);
  });

  test('readItem: hidden (no row) and missing (no row) and a malformed id are the same NotFound; nothing is queried for the last two', async () => {
    const { db, calls } = fakeDb(() => []);
    await expect(readItem({ audiences: INTERN }, ITEM, { db, names })).rejects.toMatchObject({ name: 'LibraryNotFound', message: 'not found' });
    await expect(readItem({ audiences: INTERN }, 'not-a-uuid', { db, names })).rejects.toMatchObject({ name: 'LibraryNotFound', message: 'not found' });
    await expect(readItem({ audiences: [] }, ITEM, { db, names })).rejects.toMatchObject({ name: 'LibraryNotFound', message: 'not found' });
    expect(calls.length).toBe(1);
    expect(calls[0].options.replacements).toEqual({ id: ITEM, libraryAudiences: ['employees_and_interns'] });
  });

  test('readItem returns the envelope\'s fields and files, the author by name, and no email', async () => {
    const env = buildEnvelope({ type: 'prompt', name: 'A', fields: { description: 'd' }, files: [{ path: 'prompt.md', text: 'Hello' }] });
    const { db } = fakeDb(() => [{ id: ITEM, type: 'prompt', name: 'A', version_id: VERSION, version_number: 2, sha256: 'f'.repeat(64),
      approved_audience: 'employees', submitter_email: OTHER, envelope: env, used_by: 0 }]);
    const item = await readItem({ audiences: ALL }, ITEM.toUpperCase(), { db, names });
    expect(item).toMatchObject({ versionNumber: 2, author: 'Olive Other', fields: { description: 'd' }, files: [{ path: 'prompt.md', text: 'Hello' }] });
    expect(JSON.stringify(item)).not.toContain('@');
  });
});

describe('My shares (C18) and withdraw', () => {
  test('reads only the signed-in person\'s submissions, and shows the reason only for sent back and rejected', async () => {
    const row = (status: string) => ({ id: VERSION, item_id: ITEM, type: 'prompt', name: 'A', status, version_number: null, created_at: '2026-12-02T10:00:00Z',
      decided_at: null, decision_note: `note for ${status}`, check_result: { blocked: false, findings: [] } });
    const { db, calls } = fakeDb(() => ['submitted', 'sent_back', 'rejected', 'approved', 'pulled', 'withdrawn'].map(row));
    const shares = await myShares(' Sam@Example.TEST ', { db });
    expect(calls[0].sql).toBe(MY_SHARES_SQL);
    expect(MY_SHARES_SQL).toContain('WHERE v.submitter_email = :me');
    expect(calls[0].options.replacements).toEqual({ me: 'sam@example.test' });
    expect(shares.map((s) => [s.status, s.reason])).toEqual([['submitted', null], ['sent_back', 'note for sent_back'], ['rejected', 'note for rejected'],
      ['approved', null], ['pulled', null], ['withdrawn', null]]);
  });

  test('withdraw: someone else\'s share and a missing one are the same NotFound, and nothing is written', async () => {
    const { db, calls } = fakeDb(() => []);
    await expect(withdrawShare('sam@example.test', VERSION, { db })).rejects.toMatchObject({ name: 'LibraryNotFound' });
    await expect(withdrawShare('sam@example.test', 'nope', { db })).rejects.toMatchObject({ name: 'LibraryNotFound' });
    expect(calls.length).toBe(1);
    expect(calls[0].sql).toContain('AND submitter_email = :me FOR UPDATE');
  });

  test('withdraw: a waiting share is withdrawn with one event; withdrawn again is the same answer and writes nothing', async () => {
    let status = 'submitted';
    const { db, calls } = fakeDb((sql) => { if (sql.startsWith('UPDATE')) status = 'withdrawn'; return sql.startsWith('SELECT') ? [{ id: VERSION, item_id: ITEM, status }] : []; });
    expect(await withdrawShare('sam@example.test', VERSION, { db })).toEqual({ id: VERSION, status: 'withdrawn', replayed: false });
    expect(calls.filter((c) => /^(UPDATE|INSERT)/.test(c.sql.trim())).length).toBe(2);
    calls.length = 0;
    expect(await withdrawShare('sam@example.test', VERSION, { db })).toEqual({ id: VERSION, status: 'withdrawn', replayed: true });
    expect(calls.filter((c) => /^(UPDATE|INSERT)/.test(c.sql.trim())).length).toBe(0);
  });

  test.each(['approved', 'sent_back', 'rejected', 'pulled'])('withdraw: a share that is %s is 409 NotWaiting', async (s) => {
    const { db, calls } = fakeDb(() => [{ id: VERSION, item_id: ITEM, status: s }]);
    await expect(withdrawShare('sam@example.test', VERSION, { db })).rejects.toMatchObject({ errorClass: 'NotWaiting' });
    expect(calls.length).toBe(1);
  });

  test('isLibraryId accepts only a uuid', () => {
    expect([ITEM, ITEM.toUpperCase(), 'x', '', null, `${ITEM}'--`].map(isLibraryId)).toEqual([true, true, false, false, false, false]);
  });
});
