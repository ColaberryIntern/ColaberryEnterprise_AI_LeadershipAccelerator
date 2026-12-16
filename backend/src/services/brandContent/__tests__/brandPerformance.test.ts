/** BE7.3 (BCE-30): LinkedIn's export and typed numbers become stored numbers; nothing is guessed or filled in. */
import { postRef, readLinkedInExport, dateOf, wholeNumber } from '../linkedInExport';
import { importLinkedIn, matchRows, saveManual } from '../performance';
import { NO_NUMBERS, type PerformanceStore, type Published, type SnapshotWrite } from '../performanceStore';
import { readWorkbook } from '../xlsxRead';
import { workbook, zipOf } from './fixtures/workbook';

const BRAND = '11111111-1111-4111-8111-111111111111';
const A = '8f3a2c11-0000-4000-8000-0000000000a1';
const B = '8f3a2c11-0000-4000-8000-0000000000a2';
const V = '8f3a2c11-0000-4000-8000-0000000000f1';
const NOW = new Date('2026-12-16T02:00:00Z'); // still Dec 15 in Central
const url = (kind: string, id: string) => `https://www.linkedin.com/feed/update/urn:li:${kind}:${id}`;
const post = (id: string, externalId: string | null, link: string | null = null): Published =>
  ({ subject: { kind: 'post', id }, title: id, url: link, external_id: externalId, published_at: '2026-12-09T14:00:00.000Z', pillar: 'build', format: 'text' });
const video: Published = { subject: { kind: 'video', id: V }, title: 'V', url: null, external_id: 'abc', published_at: '2026-12-09T14:00:00.000Z', pillar: null, format: 'short' };

/** The creator export's shape: a range on the first sheet, and two tables side by side on TOP POSTS. */
const creatorExport = (extra: string[][] = []) => workbook([
  [['Overall Performance', '12/8/2025 - 12/14/2025'], ['Impressions', '4,210']],
  [
    ['Maximum of 50 posts available'],
    ['Post URL', 'Post publish date', 'Engagements', '', 'Post URL', 'Post publish date', 'Impressions'],
    [url('activity', '7400000000000000001'), '12/9/2025', '41', '', url('activity', '7400000000000000002'), '12/10/2025', '1,900'],
    [url('activity', '7400000000000000002'), '12/10/2025', '12', '', url('activity', '7400000000000000001'), '12/9/2025', '2310'],
    ...extra,
  ],
]);

describe('reading LinkedIn\'s export', () => {
  it('joins the two TOP POSTS tables by post, with the dates the file covers', () => {
    const out = readLinkedInExport(creatorExport());
    expect(out).toMatchObject({ captured_on: '2025-12-14', period_days: 7, unreadable: [] });
    expect(out.rows).toEqual([
      { ref: 'urn:li:activity:7400000000000000001', url: expect.any(String), published_on: '2025-12-09', metrics: { impressions: 2310, engagements: 41, reactions: null, comments: null, shares: null, clicks: null } },
      { ref: 'urn:li:activity:7400000000000000002', url: expect.any(String), published_on: '2025-12-10', metrics: { impressions: 1900, engagements: 12, reactions: null, comments: null, shares: null, clicks: null } },
    ]);
  });

  it('reads one post\'s export: labels down the side', () => {
    const out = readLinkedInExport(workbook([[['Post URL', url('ugcPost', '7538667992142741504')], ['Post date', '12/15/2026'], ['Impressions', '512'], ['Reactions', '9'], ['Comments', '2'], ['Reposts', '1']]]));
    expect(out).toMatchObject({ captured_on: null, period_days: 0 });
    expect(out.rows).toEqual([{ ref: 'urn:li:ugcPost:7538667992142741504', url: expect.any(String), published_on: '2026-12-15', metrics: { impressions: 512, engagements: null, reactions: 9, comments: 2, shares: 1, clicks: null } }]);
  });

  it('reads a CSV, with a byte order mark and quoted numbers', () => {
    const out = readLinkedInExport(Buffer.from(`\uFEFFPost URL,Impressions,Likes\n${url('share', '7400000000000000009')},"1,024",7\n`));
    expect(out.rows[0]).toMatchObject({ ref: 'urn:li:share:7400000000000000009', metrics: { impressions: 1024, reactions: 7, comments: null } });
  });

  it('lists a row that is not a LinkedIn post, or has no numbers, instead of storing it', () => {
    const out = readLinkedInExport(Buffer.from(`Post URL,Impressions\nhttps://example.com/x,5\n${url('activity', '7400000000000000003')},n/a\n`));
    expect(out.rows).toEqual([]);
    expect(out.unreadable.map((r) => r.reason)).toEqual(['This is not the address of a LinkedIn post.', 'The file gives no numbers for this post.']);
  });

  it.each([
    ['a PDF', Buffer.from('%PDF-1.7 ...')],
    ['an empty file', Buffer.alloc(0)],
    ['a zip that is not a workbook', zipOf({ 'hello.txt': 'hi' })],
    ['a workbook with no posts', workbook([[['Followers', '10']]])],
    ['a broken zip', Buffer.from([0x50, 0x4b, 3, 4, 1, 2, 3])],
  ])('refuses %s in plain words', (_name, file) => {
    expect(() => readLinkedInExport(file)).toThrow(expect.objectContaining({ name: 'WorkbookError' }));
  });

  it('refuses a small file that unpacks to something huge', () => {
    const bomb = zipOf({ 'xl/worksheets/sheet1.xml': `<worksheet>${' '.repeat(9 * 1024 * 1024)}</worksheet>` });
    expect(bomb.length).toBeLessThan(100_000);
    expect(() => readWorkbook(bomb)).toThrow('too large');
  });

  it('numbers and dates: only whole numbers and real dates, never a zero for a blank', () => {
    expect(['12', '1,234', '7.0', '', '-3', '4.5', '1e9', undefined].map((v) => wholeNumber(v))).toEqual([12, 1234, 7, null, null, null, null, null]);
    expect(['1/5/2027', '2027-01-05', '46027', '13/45/2027', 'soon'].map((v) => dateOf(v))).toEqual(['2027-01-05', '2027-01-05', '2026-01-05', null, null]);
  });

  it('finds the post id in every address LinkedIn gives out', () => {
    expect(postRef('https://www.linkedin.com/feed/update/urn%3Ali%3AugcPost%3A7538667992142741504/')).toBe('urn:li:ugcPost:7538667992142741504');
    expect(postRef('https://www.linkedin.com/posts/ali_split-the-work-activity-7400000000000000001-Ab3d?utm_source=share')).toBe('urn:li:activity:7400000000000000001');
    expect(postRef('https://www.linkedin.com/in/ali')).toBeNull();
    expect(postRef('100%')).toBeNull();
  });
});

describe('matching rows to posts', () => {
  const row = (kind: string, id: string, n = 1) => ({ ref: `urn:li:${kind}:${id}`, url: url(kind, id), published_on: null, metrics: { ...NO_NUMBERS, impressions: n } });

  it('the recorded id or address matches; the same digits under another kind do not', () => {
    const posts = [post(A, 'urn:li:ugcPost:7000000001'), post(B, null, url('share', '7000000002'))];
    const out = matchRows([row('ugcPost', '7000000001'), row('share', '7000000002'), row('activity', '7000000001')], posts, []);
    expect(out.matched.map((m) => m.itemId)).toEqual([A, B]);
    expect(out.unmatched).toEqual([expect.objectContaining({ ref: 'urn:li:activity:7000000001', reason: 'No post here has this LinkedIn id.' })]);
  });

  it('Ali\'s pick counts, now and from an earlier file, but never beats a recorded id or takes another brand\'s post', () => {
    const posts = [post(A, 'urn:li:ugcPost:7000000001'), post(B, null)];
    const picked = { 'urn:li:activity:7000000008': B, 'urn:li:activity:7000000009': 'f0000000-0000-4000-8000-000000000000', 'urn:li:activity:7000000010': A };
    const out = matchRows([row('activity', '7000000010'), row('activity', '7000000008'), row('activity', '7000000009'), row('ugcPost', '7000000001')], posts, [], picked);
    expect(out.matched.map((m) => [m.row.ref, m.itemId])).toEqual([['urn:li:ugcPost:7000000001', A], ['urn:li:activity:7000000008', B]]);
    expect(out.unmatched.map((u) => u.reason)).toEqual(['Another row of this file is already that post.', 'The post you chose is not a live LinkedIn post of this brand.']);
    expect(matchRows([row('activity', '7000000008')], posts, [{ ref: 'urn:li:activity:7000000008', itemId: B }]).matched).toHaveLength(1);
    expect(matchRows([row('activity', '7000000008')], posts, [{ ref: 'urn:li:activity:7000000008', itemId: 'gone' }]).unmatched).toHaveLength(1);
  });
});

/** Keeps rows the way the table's unique key does. */
function fakeStore(published: Published[]) {
  const rows = new Map<string, SnapshotWrite>();
  const key = (r: SnapshotWrite) => [r.subject.id, r.source, r.capturedOn, r.periodDays].join('|');
  const store: PerformanceStore = {
    published: async () => published,
    knownRefs: async () => [...rows.values()].filter((r) => r.source === 'import' && r.externalRef).map((r) => ({ ref: r.externalRef as string, itemId: r.subject.id })),
    save: jest.fn(async (list: SnapshotWrite[]) => {
      let created = 0;
      for (const r of list) { if (!rows.has(key(r))) created += 1; rows.set(key(r), r); }
      return { created, updated: list.length - created };
    }),
    snapshots: async () => [],
  };
  return { store, rows };
}

describe('import', () => {
  const posts = [post(A, 'urn:li:activity:7400000000000000001'), video];

  it('saves what matches, lists what does not, and a second run adds nothing', async () => {
    const { store, rows } = fakeStore(posts);
    const run = () => importLinkedIn({ brandId: BRAND, file: creatorExport(), enteredBy: 'admin-1' }, store, NOW);
    expect(await run()).toMatchObject({ saved: 1, created: 1, updated: 0, captured_on: '2025-12-14', period_days: 7, unmatched: [{ ref: 'urn:li:activity:7400000000000000002', published_on: '2025-12-10' }] });
    expect(await run()).toMatchObject({ saved: 1, created: 0, updated: 1 });
    expect([...rows.values()]).toEqual([expect.objectContaining({ subject: { kind: 'post', id: A }, source: 'import', numbers: { ...NO_NUMBERS, impressions: 2310, engagements: 41 }, enteredBy: 'admin-1' })]);
  });

  it('a pick is remembered: next week\'s file matches by itself', async () => {
    const { store } = fakeStore([post(A, 'urn:li:activity:7400000000000000001'), post(B, 'urn:li:ugcPost:7538667992142741504')]);
    const first = await importLinkedIn({ brandId: BRAND, file: creatorExport(), picked: { 'urn:li:activity:7400000000000000002': B }, enteredBy: null }, store, NOW);
    expect(first).toMatchObject({ saved: 2, unmatched: [] });
    expect(await importLinkedIn({ brandId: BRAND, file: creatorExport(), enteredBy: null }, store, NOW)).toMatchObject({ saved: 2, created: 0, unmatched: [] });
  });

  it('with no match it writes nothing, and a file with no dates is stored on today in Central', async () => {
    const { store } = fakeStore([video]);
    expect(await importLinkedIn({ brandId: BRAND, file: Buffer.from(`Post URL,Impressions\n${url('activity', '7400000000000000001')},5`), enteredBy: null }, store, NOW))
      .toMatchObject({ saved: 0, captured_on: '2026-12-15', period_days: 0 });
    expect(store.save).not.toHaveBeenCalled();
  });

  it('a file of more than 500 posts is refused before anything is read or written', async () => {
    const { store } = fakeStore(posts);
    const csv = ['Post URL,Impressions', ...Array.from({ length: 501 }, (_, i) => `${url('activity', String(7400000000 + i))},1`)].join('\n');
    await expect(importLinkedIn({ brandId: BRAND, file: Buffer.from(csv), enteredBy: null }, store, NOW)).rejects.toMatchObject({ status: 400 });
    expect(store.save).not.toHaveBeenCalled();
  });
});

describe('typed numbers', () => {
  const typed = (subject: Published['subject'], numbers: Record<string, number | null>, s = fakeStore([post(A, null), video])) =>
    saveManual({ brandId: BRAND, subject, numbers, enteredBy: 'admin-1' }, s.store, NOW);

  it('are totals on today in Central; typing again the same day corrects, not adds', async () => {
    const s = fakeStore([post(A, null), video]);
    expect(await typed(video.subject, { views: 120, watch_minutes: 44, subscribers_gained: null }, s)).toEqual({ created: true });
    expect(await typed(video.subject, { views: 130 }, s)).toEqual({ created: false });
    expect([...s.rows.values()]).toEqual([expect.objectContaining({ source: 'manual', capturedOn: '2026-12-15', periodDays: 0, numbers: { ...NO_NUMBERS, views: 130 } })]);
  });

  it('refuses nothing at all, a YouTube number on a LinkedIn post, and a post that is not the brand\'s', async () => {
    await expect(typed(video.subject, { views: null })).rejects.toMatchObject({ status: 400 });
    await expect(typed({ kind: 'post', id: A }, { views: 3 })).rejects.toMatchObject({ status: 400 });
    await expect(typed({ kind: 'post', id: V }, { impressions: 3 })).rejects.toMatchObject({ status: 404 });
  });

  it('zero is a number', async () => {
    await expect(typed({ kind: 'post', id: A }, { comments: 0 })).resolves.toEqual({ created: true });
  });
});
