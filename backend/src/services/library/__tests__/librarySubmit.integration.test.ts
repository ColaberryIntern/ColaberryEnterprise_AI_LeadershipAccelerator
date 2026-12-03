/**
 * INTEGRATION TEST (LB2.4, CC-20261201-hn2n): submitting, withdrawing and browsing on a REAL Postgres, through the shared
 * D8 setup (db/__tests__/helpers/libraryPlatformSchema.ts), so the Library tables, indexes, CHECK rules and triggers are
 * the ones startBoard() creates. Requires DATABASE_URL; the CI integration tier gives this file its own empty database.
 * Never point it at a real database.
 *
 * What it proves:
 *   T13/limit  six shares from one person at the same moment: exactly five saved and one DailyLimit (the advisory lock);
 *              a retry after a lost response (and two same-key requests at once) returns the first share and adds nothing;
 *              a retry is answered even when the day's limit is used up; the same key with other form text is 409 (C9)
 *   time       the Central day across both daylight-saving changes of 2026 and a year boundary, with rows written at
 *              exact instants either side of local midnight
 *   C5         a new version of an item the person can see; an employee-only item named by an intern is NotFound
 *   C8/paging  Global's first, middle and last page, and the intern's view, from live versions only
 *   withdraw   own waiting share only, once, with one event
 *   errors     a real database error (lock_not_available while another session holds the person's lock): nothing saved
 * Every test also checks that no SQL error was recorded unless it caused one on purpose.
 */
import { closeLibraryPlatformSchema, type PlatformSchema } from '../../../db/__tests__/helpers/libraryPlatformSchema';

const HAS_DB = Boolean(process.env.DATABASE_URL);
const describeIfDb = HAS_DB ? describe : describe.skip;
if (!HAS_DB) {
  // eslint-disable-next-line no-console
  console.warn('[librarySubmit.integration] SKIPPED: no DATABASE_URL. These prove the submit flow against a real Postgres; without one they are not evidence.');
}

jest.setTimeout(240_000);
let ps: PlatformSchema;
let db: import('sequelize').Sequelize;
let S: typeof import('../librarySubmit');
let R: typeof import('../libraryRead');
let H: typeof import('../libraryHash');
const ALL = ['employees', 'employees_and_interns'] as const;
const INTERN = ['employees_and_interns'] as const;

if (HAS_DB) {
  beforeAll(async () => {
    const { setupLibraryPlatformSchema } = await import('../../../db/__tests__/helpers/libraryPlatformSchema');
    ps = await setupLibraryPlatformSchema();
    db = ps.sequelize;
    S = await import('../librarySubmit');
    R = await import('../libraryRead');
    H = await import('../libraryHash');
    ps.assertNoSqlErrors();
  });
  afterEach(() => { if (ps) ps.assertNoSqlErrors(); });
  afterAll(async () => { await closeLibraryPlatformSchema(); });
}

let n = 0;
const person = (label: string) => `${label}.${++n}.${Date.now() % 100000}@submit.test`;
const prompt = (text: string, why = 'Saves time') => ({ type: 'prompt' as const, name: `Prompt ${text}`,
  fields: { description: 'Summarize the week', expectedOutput: 'A short list', example: 'Five bullets', whyYouUseIt: why },
  files: [{ path: 'prompt.md', text: `Summarize ${text} in five bullets.` }] });
const submit = (email: string, key: string, share = prompt(key), extra: { itemId?: string; audiences?: readonly string[]; now?: () => Date } = {}) =>
  S.submitLibraryShare({ email, audiences: (extra.audiences ?? ALL) as any, idempotencyKey: key, itemId: extra.itemId ?? null, share }, { db, now: extra.now });
const one = async <T extends object>(sql: string, replacements: Record<string, unknown> = {}) =>
  (await db.query<T>(sql, { replacements, type: (await import('sequelize')).QueryTypes.SELECT }))[0];
const versionsOf = async (email: string) => Number((await one<{ n: string }>('SELECT count(*) AS n FROM library_versions WHERE submitter_email = :email', { email })).n);

/** A version written directly at an exact instant (the trigger leaves created_at alone on INSERT). */
async function versionAt(email: string, key: string, at: string): Promise<void> {
  const item = await one<{ id: string }>("INSERT INTO library_items (type, name, owner_email) VALUES ('prompt', :name, :email) RETURNING id", { name: key, email });
  const envelope = H.buildEnvelope(prompt(key));
  await db.query(`INSERT INTO library_versions (item_id, envelope, sha256, check_result, submitter_email, idempotency_key, status, created_at)
    VALUES (:item, :envelope, :sha, '{"blocked":false,"findings":[]}'::jsonb, :email, :key, 'submitted', :at)`,
  { replacements: { item: item.id, envelope, sha: H.sha256Hex(envelope), email, key, at } });
}

/** A live, approved item for Global, with its own audience on the version (C8). */
async function liveItem(type: 'skill' | 'prompt', name: string, audience: string, owner = 'owner@submit.test'): Promise<string> {
  const item = await one<{ id: string }>('INSERT INTO library_items (type, name, owner_email) VALUES (:type, :name, :owner) RETURNING id', { type, name, owner });
  const envelope = H.buildEnvelope({ type, name, fields: { description: `about ${name}` }, files: [{ path: 'x.md', text: `text of ${name}` }] });
  const v = await one<{ id: string }>(`INSERT INTO library_versions (item_id, envelope, sha256, check_result, submitter_email, idempotency_key, status)
    VALUES (:item, :envelope, :sha, '{"blocked":false,"findings":[]}'::jsonb, :owner, :key, 'submitted') RETURNING id`,
  { item: item.id, envelope, sha: H.sha256Hex(envelope), owner, key: `live-${name}`.slice(0, 64) });
  await db.query("UPDATE library_versions SET status = 'approved', approved_audience = :audience, version_number = 1 WHERE id = :id", { replacements: { audience, id: v.id } });
  await db.query('UPDATE library_items SET live_version_id = :v WHERE id = :id', { replacements: { v: v.id, id: item.id } });
  return item.id;
}

describeIfDb('the daily limit and idempotency on real Postgres', () => {
  it('six shares sent at once: exactly five are saved and exactly one is a DailyLimit refusal', async () => {
    const email = person('six');
    const results = await Promise.allSettled(Array.from({ length: 6 }, (_, i) => submit(email, `six-key-00${i}`)));
    const refused = results.filter((r) => r.status === 'rejected') as PromiseRejectedResult[];
    expect(results.filter((r) => r.status === 'fulfilled').length).toBe(5);
    expect(refused.map((r) => r.reason.errorClass)).toEqual(['DailyLimit']);
    expect(await versionsOf(email)).toBe(5);
  });

  it('a retry after a lost response returns the first share and creates nothing, even after the limit is used up', async () => {
    const email = person('retry');
    const first = await submit(email, 'retry-key-1');
    for (let i = 2; i <= 5; i++) await submit(email, `retry-key-${i}`);
    const again = await submit(email, 'retry-key-1');
    expect(again).toMatchObject({ versionId: first.versionId, itemId: first.itemId, replayed: true, sharesToday: 5 });
    expect(await versionsOf(email)).toBe(5);
    const events = await one<{ n: string }>("SELECT count(*) AS n FROM library_events WHERE version_id = :v AND kind = 'submitted'", { v: first.versionId });
    expect(Number(events.n)).toBe(1);
  });

  it('two requests with one key at the same moment give one row, and both get its id', async () => {
    const email = person('race');
    const [a, b] = await Promise.all([submit(email, 'race-key-1'), submit(email, 'race-key-1')]);
    expect(a.versionId).toBe(b.versionId);
    expect([a.replayed, b.replayed].sort()).toEqual([false, true]);
    expect(await versionsOf(email)).toBe(1);
  });

  it('the same key with different form text (same files) is 409 IdempotencyConflict and nothing is added (C9)', async () => {
    const email = person('c9');
    await submit(email, 'c9-key-0001', prompt('same'));
    await expect(submit(email, 'c9-key-0001', prompt('same', 'A different reason'))).rejects.toMatchObject({ errorClass: 'IdempotencyConflict' });
    expect(await versionsOf(email)).toBe(1);
  });
});

describeIfDb('the Central day across daylight-saving changes', () => {
  it.each([
    // [label, rows inside the day, a row just outside, now]
    ['fall back, 2026-11-01 (25 hours)', ['2026-11-01T05:00:00Z', '2026-11-01T06:30:00Z', '2026-11-01T07:30:00Z', '2026-11-02T05:59:59Z'], '2026-11-01T04:59:59Z', '2026-11-01T18:00:00Z'],
    ['spring forward, 2026-03-08 (23 hours)', ['2026-03-08T06:00:00Z', '2026-03-08T08:30:00Z', '2026-03-08T12:00:00Z', '2026-03-09T04:59:59Z'], '2026-03-09T05:00:00Z', '2026-03-08T18:00:00Z'],
    ['new year, 2027-01-01', ['2027-01-01T06:00:00Z', '2027-01-01T12:00:00Z', '2027-01-02T00:00:00Z', '2027-01-02T05:59:59Z'], '2027-01-01T05:59:59Z', '2027-01-01T18:00:00Z'],
  ])('%s: four rows inside plus one just outside leave room for one more, then the next is refused', async (_label, inside, outside, now) => {
    const email = person('dst');
    for (const [i, at] of [...inside, outside].entries()) await versionAt(email, `dst-${n}-${i}`, at);
    const clock = () => new Date(now);
    expect((await S.sharesToday(email, { db, now: clock })).count).toBe(4);
    await expect(submit(email, `dst-new-${n}-a`, undefined, { now: clock })).resolves.toMatchObject({ replayed: false, sharesToday: 5 });
    // That share's own created_at is today's real clock, not this day: a fifth row is written inside the day instead.
    await versionAt(email, `dst-${n}-fifth`, inside[1]);
    await expect(submit(email, `dst-new-${n}-b`, undefined, { now: clock })).rejects.toMatchObject({ errorClass: 'DailyLimit' });
  });
});

describeIfDb('items people can see (C5), Global pages (C8) and withdraw', () => {
  it('a new version of a visible item; an employee-only item named by an intern is NotFound and nothing is saved', async () => {
    const staff = await liveItem('prompt', `Staff only ${n}`, 'employees');
    const openName = `Open to all ${n}`;
    const open = await liveItem('prompt', openName, 'employees_and_interns');
    const intern = person('c5');
    await expect(submit(intern, 'c5-key-0001', undefined, { itemId: staff, audiences: INTERN })).rejects.toMatchObject({ name: 'LibraryNotFound' });
    expect(await versionsOf(intern)).toBe(0);
    const out = await submit(intern, 'c5-key-0002', { ...prompt('c5-key-0002'), name: openName }, { itemId: open, audiences: INTERN });
    expect(out.itemId).toBe(open);
  });

  it('G3: an update under another name is NameChanged and nothing is saved', async () => {
    const name = `Keeps its name ${n}`;
    const item = await liveItem('prompt', name, 'employees_and_interns');
    const who = person('g3');
    await expect(submit(who, 'g3-key-0001', prompt('g3-renamed'), { itemId: item })).rejects.toMatchObject({ errorClass: 'NameChanged' });
    expect(await versionsOf(who)).toBe(0);
    await expect(submit(who, 'g3-key-0002', { ...prompt('g3-same'), name: ` ${name} ` }, { itemId: item })).resolves.toMatchObject({ itemId: item });
  });

  it('G2: a new item named like a listed item is NameTaken for someone who can see it, case ignored; an intern who cannot is not told', async () => {
    const name = `Staff tool ${n}`;
    await liveItem('prompt', name, 'employees');
    const staff = person('g2s');
    await expect(submit(staff, 'g2-key-0001', { ...prompt('g2-a'), name: name.toUpperCase() })).rejects.toMatchObject({ errorClass: 'NameTaken' });
    expect(await versionsOf(staff)).toBe(0);
    const intern = person('g2i');
    await expect(submit(intern, 'g2-key-0002', { ...prompt('g2-b'), name }, { audiences: INTERN })).resolves.toMatchObject({ replayed: false });
  });

  it('G2: a share not yet live is not a clash, and the owner of a listed item is not refused for its own name', async () => {
    const owner = person('g2o');
    const name = `Owned ${n}`;
    await liveItem('prompt', name, 'employees_and_interns', owner);
    await expect(submit(owner, `g2-own-${n}`, { ...prompt(`g2-own-${n}`), name })).resolves.toMatchObject({ replayed: false });
    const a = person('g2w');
    const waiting = `Waiting ${n}`;
    await submit(a, 'g2-key-0004', { ...prompt('g2-w1'), name: waiting });
    await expect(submit(person('g2x'), 'g2-key-0005', { ...prompt('g2-w2'), name: waiting })).resolves.toMatchObject({ replayed: false });
  });

  it('Global: the first, a middle and the last page; past the end is empty; an intern sees only their audience', async () => {
    for (let i = 0; i < 51; i++) await liveItem('skill', `Paged ${String(i).padStart(2, '0')}`, i === 50 ? 'employees' : 'employees_and_interns');
    const viewer = { email: 'reader@submit.test', audiences: ALL };
    const names = async () => () => undefined;
    const p1 = await R.listGlobal(viewer, { type: 'skill', page: 1 }, { db, names });
    const p2 = await R.listGlobal(viewer, { type: 'skill', page: 2 }, { db, names });
    const p3 = await R.listGlobal(viewer, { type: 'skill', page: 3 }, { db, names });
    expect([p1.items.length, p2.items.length, p3.items.length, p1.total, p1.pages]).toEqual([50, 1, 0, 51, 2]);
    expect(p1.items[0].name).toBe('Paged 00');
    expect(p2.items[0].name).toBe('Paged 50');
    const intern = await R.listGlobal({ email: 'i@submit.test', audiences: INTERN }, { type: 'skill', page: 1 }, { db, names });
    expect([intern.total, intern.items.some((i) => i.name === 'Paged 50')]).toEqual([50, false]);
    const hidden = p2.items[0].id;
    await expect(R.readItem({ audiences: INTERN }, hidden, { db, names })).rejects.toMatchObject({ name: 'LibraryNotFound' });
    await expect(R.readItem({ audiences: INTERN }, '00000000-0000-4000-8000-000000000000', { db, names })).rejects.toMatchObject({ name: 'LibraryNotFound' });
    expect((await R.readItem({ audiences: ALL }, hidden, { db, names })).files).toEqual([{ path: 'x.md', text: 'text of Paged 50' }]);
  });

  it('withdraw: own waiting share once, with one event; someone else cannot; my shares shows it withdrawn', async () => {
    const email = person('wd');
    const s = await submit(email, 'wd-key-0001');
    await expect(R.withdrawShare(person('other'), s.versionId, { db })).rejects.toMatchObject({ name: 'LibraryNotFound' });
    expect(await R.withdrawShare(email, s.versionId, { db })).toEqual({ id: s.versionId, status: 'withdrawn', replayed: false });
    expect(await R.withdrawShare(email, s.versionId, { db })).toEqual({ id: s.versionId, status: 'withdrawn', replayed: true });
    const events = await one<{ n: string }>("SELECT count(*) AS n FROM library_events WHERE version_id = :v AND kind = 'withdrawn'", { v: s.versionId });
    expect(Number(events.n)).toBe(1);
    expect((await R.myShares(email, { db })).map((m) => m.status)).toEqual(['withdrawn']);
  });
});

describeIfDb('a database error', () => {
  it('while another session holds this person\'s lock, the submit fails with lock_not_available and saves nothing', async () => {
    const email = person('lock');
    let release!: () => void;
    const held = new Promise<void>((r) => { release = r; });
    let locked!: () => void;
    const isLocked = new Promise<void>((r) => { locked = r; });
    const holder = db.transaction(async (t) => {
      await db.query('SELECT pg_advisory_xact_lock(hashtextextended(:k, 0))', { replacements: { k: `library_submit:${email}` }, transaction: t });
      locked();
      await held;
    });
    await isLocked;
    const err = await submit(email, 'lock-key-01').catch((e) => e);
    release();
    await holder;
    expect((err as { parent?: { code?: string } }).parent?.code).toBe('55P03');
    expect(await versionsOf(email)).toBe(0);
    expect(ps.takeSqlErrors().map((e) => e.code)).toEqual(['55P03']);
  });
});
