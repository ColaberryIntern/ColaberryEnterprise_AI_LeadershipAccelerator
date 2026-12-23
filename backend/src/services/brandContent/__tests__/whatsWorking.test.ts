/** Release 5, W2: what's working, scored from rows. Pure: same rows and week, same answer. */
import { NO_NUMBERS, type Numbers, type Published, type Snapshot } from '../performanceStore';
import type { ClickRow, SignupRow } from '../resultsStore';
import { evaluate, median, twoWeeksRunning, verdictOf, type EvalRows } from '../whatsWorking';

const W = '2027-02-01'; // a Monday. Cutoff: Mon Feb 8 00:00 CST = 06:00Z. Window from Mon Dec 14 00:00 CST = 06:00Z.
const CUTOFF = '2027-02-08T06:00:00.000Z';
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

const post = (n: number, over: Partial<Published> = {}): Published => ({
  subject: { kind: 'post', id: id(n) }, title: `P${n}`, url: null, external_id: null, published_at: '2027-01-20T18:00:00.000Z',
  pillar: null, format: null, post_kind: null, source: null, ...over,
});
const clicks = (n: number, times: number, at = '2027-01-21T18:00:00.000Z'): ClickRow[] =>
  Array.from({ length: times }, (_, i) => ({ id: `c${n}-${i}-${at}`, kind: 'offer_post', ref: id(n), at }));
const signup = (lead: number, n: number, at = '2027-01-22T18:00:00.000Z', booked: string | null = null): SignupRow => ({
  lead_id: lead, signed_up_at: at, booked,
  attribution: { first: null, last: { at, link_id: 'l', kind: 'offer_post', ref: id(n), content_item_id: id(n) }, via_profile: false },
});
const snap = (n: number, numbers: Partial<Numbers>, captured_on = '2027-02-01', period_days = 0): Snapshot => ({
  id: `s${n}-${captured_on}`, subject: { kind: 'post', id: id(n) }, source: 'import', captured_on, period_days, numbers: { ...NO_NUMBERS, ...numbers },
});
const rows = (over: Partial<EvalRows> = {}): EvalRows => ({ published: [], clicks: [], signups: [], snapshots: [], ...over });
/** n posts, post i scoring `scores[i]` through tracked clicks only (3 points each), with a snapshot so none is no_file. */
function scored(scores: number[], tag: (i: number) => Partial<Published> = () => ({})): EvalRows {
  return rows({
    published: scores.map((_, i) => post(i + 1, tag(i))),
    clicks: scores.flatMap((s, i) => clicks(i + 1, s / 3)),
    snapshots: scores.map((_, i) => snap(i + 1, {})),
  });
}

describe('median', () => {
  it.each([[[], 0], [[7], 7], [[3, 1, 2], 2], [[4, 1, 3, 2], 2.5], [[0, 0, 9, 9], 4.5]])('%j -> %d', (values, m) => expect(median(values)).toBe(m));
});

describe('verdictOf', () => {
  it.each([
    [5, 10, 15, 10, 'beats'], [5, 10, 14.9, 10, 'level'], [5, 10, 5, 10, 'trails'], [5, 10, 5.1, 10, 'level'],
    [4, 10, 100, 10, 'too_few'], [5, 9, 100, 10, 'too_few'], [5, 10, 100, 0, 'too_few'],
  ] as const)('%d in group, %d in all, median %d vs %d -> %s', (g, all, gm, bm, v) => expect(verdictOf(g, all, gm, bm)).toBe(v));
});

describe('evaluate', () => {
  it('weights: 25 booked, 10 sign-ups, 3 clicks, 2 comments, 2 shares, 0.5 reactions', () => {
    const e = evaluate(rows({
      published: [post(1)], clicks: clicks(1, 2), signups: [signup(1, 1, undefined, 'call:1'), signup(2, 1)],
      snapshots: [snap(1, { comments: 3, shares: 1, reactions: 5, impressions: 200 })],
    }), W);
    const [p] = e.posts;
    expect(p.score).toBe(25 * 1 + 10 * 2 + 3 * 2 + 2 * 3 + 2 * 1 + 0.5 * 5);
    expect([p.booked, p.signups.n, p.clicks.n]).toEqual([{ n: 1, rows: ['call:1'] }, 2, 2]);
    expect(p.rate).toBe(((5 + 3 + 1) * 1000) / 200);
    expect([p.no_file, p.snapshot]).toEqual([false, 's1-2027-02-01']);
  });

  it('no snapshot before the cutoff scores the network numbers as 0 and marks no_file; impressions 0 or null give a null rate', () => {
    const e = evaluate(rows({
      published: [post(1), post(2), post(3)],
      snapshots: [snap(1, { reactions: 4, impressions: 0 }), snap(2, { reactions: 4 }), snap(3, { reactions: 99 }, '2027-02-08')],
    }), W);
    expect(e.posts.map((p) => [p.score, p.rate, p.no_file])).toEqual([[2, null, false], [2, null, false], [0, null, true]]);
  });

  it('the window and cutoff edges, in Central time', () => {
    const e = evaluate(rows({
      published: [
        post(1, { published_at: '2026-12-14T06:00:00.000Z' }), // Mon Dec 14 00:00 CST: in
        post(2, { published_at: '2026-12-14T05:59:59.000Z' }), // Sun Dec 13 23:59:59 CST: out
        post(3, { published_at: '2027-02-08T05:59:59.000Z' }), // Sun Feb 7 23:59:59 CST: in
        post(4, { published_at: CUTOFF }), // Mon Feb 8 00:00 CST: out
        post(5, { subject: { kind: 'video', id: id(5) } }), // a video is not a post
      ],
      clicks: [...clicks(3, 1, '2027-02-08T05:59:59.000Z'), ...clicks(3, 1, CUTOFF)],
      signups: [signup(1, 3, '2027-02-08T05:59:59.000Z', 'call:in'), signup(2, 3, CUTOFF, 'call:out')],
    }), W);
    expect(e.window.rows).toEqual([id(1), id(3)]);
    expect([e.window_start, e.cutoff]).toEqual(['2026-12-14T06:00:00.000Z', CUTOFF]);
    const p3 = e.posts.find((p) => p.id === id(3))!;
    expect([p3.clicks.n, p3.signups.rows, p3.booked.rows]).toEqual([1, ['1'], ['call:in']]);
  });

  it('a booking counts only when its sign-up came before the cutoff', () => {
    const e = evaluate(rows({ published: [post(1)], signups: [signup(1, 1, CUTOFF, 'call:late')] }), W);
    expect([e.posts[0].booked.n, e.posts[0].signups.n, e.posts[0].score]).toEqual([0, 0, 0]);
  });

  it('a snapshot captured on W+7 is not counted; the latest one before it is', () => {
    const e = evaluate(rows({ published: [post(1)], snapshots: [snap(1, { comments: 1 }, '2027-02-07'), snap(1, { comments: 50 }, '2027-02-08')] }), W);
    expect(e.posts[0].comments).toBe(1);
  });

  it('two snapshots of the same day and length give the same numbers in either order', () => {
    const a = snap(1, { comments: 1 }, '2027-02-05');
    const b = { ...snap(1, { comments: 9 }, '2027-02-05'), id: 's1-other' };
    const one = evaluate(rows({ published: [post(1)], snapshots: [a, b] }), W);
    const two = evaluate(rows({ published: [post(1)], snapshots: [b, a] }), W);
    expect(two.posts[0].comments).toBe(one.posts[0].comments);
  });

  it('groups by kind, pillar, format and (pillar, source); untagged posts are in no group of that dimension', () => {
    const e = evaluate(rows({
      published: [post(1, { post_kind: 'role_shift', pillar: 'build', format: 'text', source: 'class_recap' }), post(2, { pillar: 'build' }), post(3)],
    }), W);
    expect(e.groups.map((g) => [g.dimension, g.value, g.posts.rows])).toEqual([
      ['post_kind', 'role_shift', [id(1)]], ['pillar', 'build', [id(1), id(2)]], ['format', 'text', [id(1)]], ['pillar_source', 'build|class_recap', [id(1)]],
    ]);
  });

  it('beats and trails against the brand median, with 5 in the group and 10 in all', () => {
    // Brand median of [3x5, 30x5] = 16.5. The 30s beat (>= 24.75), the 3s trail (<= 8.25).
    const e = evaluate(scored([3, 3, 3, 3, 3, 30, 30, 30, 30, 30], (i) => ({ post_kind: i < 5 ? 'other' : 'role_shift' })), W);
    expect(e.brand_median).toBe(16.5);
    expect(e.groups.map((g) => [g.value, g.median, g.verdict])).toEqual([['other', 3, 'trails'], ['role_shift', 30, 'beats']]);
  });

  it('4 in a group is too_few, 9 in all is too_few, a brand median of 0 gives no verdicts', () => {
    const four = evaluate(scored([3, 3, 3, 3, 3, 3, 30, 30, 30, 30], (i) => ({ post_kind: i < 6 ? 'other' : 'role_shift' })), W);
    expect(four.groups.find((g) => g.value === 'role_shift')?.verdict).toBe('too_few');
    const nine = evaluate(scored([3, 3, 3, 3, 3, 30, 30, 30, 30], (i) => ({ post_kind: i < 5 ? 'other' : 'role_shift' })), W);
    expect(nine.groups.every((g) => g.verdict === 'too_few')).toBe(true);
    const zero = evaluate(scored([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 3, 3, 3, 3, 3], (i) => ({ post_kind: i < 10 ? 'other' : 'role_shift' })), W);
    expect(zero.brand_median).toBe(0);
    expect(zero.groups.every((g) => g.verdict === 'too_few')).toBe(true);
  });

  it('the same rows in any order give the same answer', () => {
    const r = scored([3, 6, 9, 12, 15, 18, 21, 24, 27, 30], (i) => ({ post_kind: i % 2 ? 'other' : 'role_shift', pillar: i % 3 ? 'build' : 'pov' }));
    const shuffled: EvalRows = { published: [...r.published].reverse(), clicks: [...r.clicks].reverse(), signups: [], snapshots: [...r.snapshots].reverse() };
    expect(evaluate(shuffled, W)).toEqual(evaluate(r, W));
  });

  it('sign-ups in any order credit the same rows in the same order', () => {
    const ups = [signup(5, 1, '2027-01-22T18:00:00.000Z', 'call:5'), signup(3, 1, '2027-01-22T18:00:00.000Z'), signup(4, 1, '2027-01-21T18:00:00.000Z', 'call:4')];
    const a = evaluate(rows({ published: [post(1)], signups: ups }), W);
    const b = evaluate(rows({ published: [post(1)], signups: [...ups].reverse() }), W);
    expect(b).toEqual(a);
    expect([a.posts[0].signups.rows, a.posts[0].booked.rows]).toEqual([['4', '3', '5'], ['call:4', 'call:5']]);
  });

  it('refuses a week that does not start on a Monday', () => {
    expect(() => evaluate(rows(), '2027-02-02')).toThrow(RangeError);
  });
});

describe('twoWeeksRunning', () => {
  const tag = (i: number) => ({ post_kind: i < 5 ? 'other' : 'role_shift' });

  it('the same verdict in E(W) and E(W-7) is two weeks running; a pillar_source group never is', () => {
    const r = scored([3, 3, 3, 3, 3, 30, 30, 30, 30, 30], (i) => ({ ...tag(i), pillar: 'build', source: i < 5 ? 'composer' : 'class_recap' }));
    expect(twoWeeksRunning(r, W).map((x) => [x.now.value, x.now.verdict, x.before.verdict])).toEqual([['other', 'trails', 'trails'], ['role_shift', 'beats', 'beats']]);
  });

  it('one week only is not two weeks running', () => {
    // Five of the posts went out in week W itself, so E(W-7) has 5 posts in all: too_few.
    const r = scored([3, 3, 3, 3, 3, 30, 30, 30, 30, 30], (i) => ({ ...tag(i), published_at: i % 2 ? '2027-02-03T18:00:00.000Z' : '2027-01-20T18:00:00.000Z' }));
    r.clicks = r.clicks.map((c) => ({ ...c, at: '2027-02-04T18:00:00.000Z' }));
    expect(evaluate(r, W).groups.map((g) => g.verdict)).toEqual(['trails', 'beats']);
    expect(twoWeeksRunning(r, W)).toEqual([]);
  });

  it('E(W-7) is not moved by rows after its own cutoff', () => {
    const r = scored([3, 3, 3, 3, 3, 30, 30, 30, 30, 30], tag);
    const before = evaluate(r, '2027-01-25');
    const later: EvalRows = {
      ...r,
      published: [...r.published, post(99, { post_kind: 'other', published_at: '2027-02-02T18:00:00.000Z' })],
      clicks: [...r.clicks, ...clicks(1, 50, '2027-02-02T18:00:00.000Z')],
      signups: [signup(7, 2, '2027-02-03T18:00:00.000Z', 'call:7')],
      snapshots: [...r.snapshots, snap(1, { reactions: 500 }, '2027-02-02')],
    };
    expect(evaluate(later, '2027-01-25')).toEqual(before);
  });
});
