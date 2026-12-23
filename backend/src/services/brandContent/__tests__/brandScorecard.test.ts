/** BE7.3 (BCE-29, BCE-31): Results and the Monday scorecard. Every number is a count of rows, and one email per week. */
import { toneProblems } from '../approvalDigestMail';
import type { ContentTouch } from '../contentTouches';
import { NO_NUMBERS, type Published, type Snapshot } from '../performanceStore';
import { buildResults, latestNumbers } from '../results';
import type { ClickRow, SignupRow, SlotRow } from '../resultsStore';
import { buildScorecard, renderScorecard, type ScorecardInput } from '../scorecard';
import { POST_KINDS } from '../postKinds';
import { NOT_AVAILABLE, groupName, tooFewLine, waitingLine } from '../scorecardWhatsWorking';
import { resultsUrl, runScorecard, scorecardEventId, type ScorecardDeps } from '../scorecardJob';
import type { SendOnceResult } from '../../email/idempotentSend';

const BRAND = '11111111-1111-4111-8111-111111111111';
const WEEK = '2026-12-14'; // Monday to Sunday Dec 20
const pub = (kind: 'post' | 'video', id: string, over: Partial<Published> = {}): Published =>
  ({ subject: { kind, id }, title: `${kind} ${id}`, url: null, external_id: null, published_at: '2026-12-15T18:15:00.000Z', pillar: 'build', format: 'text', ...over });
const click = (id: string, kind: ClickRow['kind'], ref: string, at = '2026-12-16T15:00:00.000Z'): ClickRow => ({ id, kind, ref, at });
const touch = (kind: ContentTouch['kind'], ref: string): ContentTouch => ({ at: '2026-12-16T15:00:00.000Z', link_id: 'l', kind, ref, content_item_id: kind === 'offer_post' ? ref : null });
const signup = (lead_id: number, first: ContentTouch | null, last: ContentTouch | null, over: Partial<SignupRow> = {}): SignupRow =>
  ({ lead_id, signed_up_at: '2026-12-16T16:00:00.000Z', attribution: { first, last, via_profile: false }, booked: null, ...over });
const slot = (id: string, over: Partial<SlotRow> = {}): SlotRow => ({
  id, local_date: '2026-12-15', slot_key: 'pm', scheduled_for: '2026-12-15T18:15:00.000Z', state: 'published', reason: null, pillar: 'build', format: 'text',
  item_id: `i-${id}`, item_status: 'published', human_approved: true, title: id, ...over,
});
const snap = (id: string, subject: Snapshot['subject'], over: Partial<Snapshot> = {}): Snapshot =>
  ({ id, subject, source: 'manual', captured_on: '2026-12-18', period_days: 0, numbers: { ...NO_NUMBERS }, ...over });

const POSTS = [pub('post', 'p1'), pub('post', 'p2', { pillar: 'pov', format: 'carousel' }), pub('video', 'v1', { pillar: null, format: 'short' })];
const CLICKS = [
  click('c1', 'offer_post', 'p1'), click('c2', 'offer_post', 'p1'), click('c3', 'youtube_description', 'v1'), click('c4', 'youtube_pinned', 'v1'),
  click('c5', 'profile', 'profile'), click('early', 'offer_post', 'p1', '2026-12-15T18:14:59.000Z'), click('ghost', 'offer_post', 'never-published'),
];
const SIGNUPS = [
  signup(1, touch('offer_post', 'p1'), touch('youtube_pinned', 'v1'), { booked: 'meeting:m1' }),
  signup(2, touch('offer_post', 'p1'), touch('offer_post', 'p1')),
  signup(3, touch('offer_post', 'deleted'), touch('offer_post', 'deleted')),
  signup(4, null, null, { attribution: { first: null, last: null, via_profile: true } }),
  signup(5, null, null, { attribution: null, booked: 'call:c9' }),
];

describe('results', () => {
  const r = buildResults(POSTS, CLICKS, SIGNUPS, []);
  const row = (id: string) => r.rows.find((x) => x.id === id)!;

  it('counts people\'s clicks from the moment the post went live, by the rows themselves', () => {
    expect(row('p1').clicks).toEqual({ n: 2, rows: ['c1', 'c2'] });
    expect(row('v1').clicks.rows).toEqual(['c3', 'c4']);
    expect(row('p2').clicks).toEqual({ n: 0, rows: [] });
    expect(r.profile.clicks.rows).toEqual(['c5']);
  });

  it('credits each sign-up once, to the last post or video, and never guesses', () => {
    expect([row('p1').leads.rows, row('v1').leads.rows, r.gone.leads.rows, r.profile.leads.rows, r.direct.leads.rows]).toEqual([['2'], ['1'], ['3'], ['4'], ['5']]);
    expect(row('p1').first_for.rows).toEqual(['1', '2']);
    expect([row('v1').booked.rows, r.direct.booked.rows]).toEqual([['meeting:m1'], ['call:c9']]);
  });

  it('the totals are the sums of the lines', () => {
    const lines = [...r.rows, r.profile, r.direct, r.gone];
    for (const k of ['clicks', 'leads', 'booked'] as const) expect(r.totals[k]).toBe(lines.reduce((n, l) => n + l[k].n, 0));
    expect(r.totals).toEqual({ clicks: 5, leads: SIGNUPS.length, booked: 2 });
  });

  it('shows the newest total to date, else the newest period, else nothing', () => {
    const s = { kind: 'post', id: 'p1' } as const;
    const week = snap('week', s, { source: 'import', captured_on: '2026-12-20', period_days: 7 });
    expect(latestNumbers([week, snap('old', s, { captured_on: '2026-12-16' }), snap('new', s)], s)).toMatchObject({ id: 'new', period_days: 0 });
    expect(latestNumbers([week], s)).toMatchObject({ id: 'week', source: 'import', period_days: 7 });
    expect(latestNumbers([week], { kind: 'video', id: 'p1' })).toBeNull();
  });
});

const input = (over: Partial<ScorecardInput> = {}): ScorecardInput => ({
  brandName: 'Split the Work', weekStart: WEEK, resultsUrl: 'https://app.example/r', published: POSTS, clicks: CLICKS, signups: SIGNUPS,
  snapshots: [snap('s1', { kind: 'video', id: 'v1' }, { numbers: { ...NO_NUMBERS, views: 1200, watch_minutes: 340 } })],
  slots: [
    slot('s-pub', { item_id: 'p1' }), slot('s-appr', { state: 'scheduled', item_status: 'scheduled' }), slot('s-miss', { state: 'missed', item_status: 'ready_for_review', human_approved: false }),
    slot('s-open', { state: 'open', item_id: null, item_status: null, human_approved: false }),
  ],
  nextSlots: [
    slot('n1', { state: 'planned', item_status: 'draft', human_approved: false }), slot('n2', { state: 'skipped' }),
    slot('n3', { state: 'open', item_id: null, item_status: null, reason: 'No waiting idea fits Teardown.', local_date: '2026-12-22', scheduled_for: '2026-12-22T13:45:00.000Z' }),
  ],
  ...over,
});

describe('the scorecard\'s numbers', () => {
  const c = buildScorecard(input());

  it('planned, approved, published and missed are the plan\'s own slots; other live posts are named apart', () => {
    expect(c.plan).toEqual({
      planned: { n: 3, rows: ['s-pub', 's-appr', 's-miss'] }, approved: { n: 2, rows: ['s-pub', 's-appr'] }, published: { n: 1, rows: ['s-pub'] },
      missed: { n: 1, rows: ['s-miss'] }, outside_plan: { n: 1, rows: ['p2'] },
    });
  });

  it('counts only the week, Monday 12:00 AM to Sunday midnight Central, but keeps credit for older posts', () => {
    const edge = buildScorecard(input({
      published: [pub('post', 'p1', { published_at: '2026-11-01T12:00:00.000Z' })],
      clicks: [click('sun', 'offer_post', 'p1', '2026-12-14T05:59:59.000Z'), click('mon', 'offer_post', 'p1', '2026-12-14T06:00:00.000Z'), click('end', 'offer_post', 'p1', '2026-12-21T05:59:59.000Z'), click('next', 'offer_post', 'p1', '2026-12-21T06:00:00.000Z')],
      signups: [signup(1, touch('offer_post', 'p1'), touch('offer_post', 'p1'), { signed_up_at: '2026-12-21T06:00:00.000Z' })],
    }));
    expect(edge.results.rows[0].clicks.rows).toEqual(['mon', 'end']);
    expect(edge.results.totals.leads).toBe(0);
  });

  it('every number equals its rows', () => {
    const counts: Array<{ n: number; rows: string[] }> = [];
    const walk = (v: unknown): void => {
      if (!v || typeof v !== 'object') return;
      if ('n' in v && 'rows' in v) counts.push(v as never); else Object.values(v).forEach(walk);
    };
    walk(c);
    expect(counts.length).toBeGreaterThan(15);
    for (const x of counts) { expect(x.n).toBe(x.rows.length); expect(new Set(x.rows).size).toBe(x.rows.length); }
  });

  it('YouTube adds up what was entered, and says so when nothing was', () => {
    expect(c.youtube).toEqual({ videos: { n: 1, rows: ['s1'] }, views: 1200, watch_minutes: 340, subscribers_gained: null });
    expect(renderScorecard(c, input()).text).toContain('Views 1,200, minutes watched 340, subscribers gained not entered, over 1 video with numbers.');
    expect(renderScorecard(buildScorecard(input({ snapshots: [] })), input()).text).toContain('No YouTube numbers were entered.');
  });

  it('what worked: too few posts, with the real count of posts in the 8 weeks (videos are not posts)', () => {
    expect(c.whats_working).toMatchObject({ available: true, week: WEEK, window: { n: 2, rows: ['p1', 'p2'] }, lines: [], pending: { n: 0, rows: [] } });
  });
});

describe('the email', () => {
  it('leads with the result and names every line of the kit\'s table', () => {
    const m = renderScorecard(buildScorecard(input()), input());
    expect(m.subject).toBe('Scorecard: Split the Work, December 14 to December 20');
    expect(m.text.split('\n').slice(0, 3)).toEqual(['Split the Work, December 14 to December 20.', '', '5 sign-ups, 2 booked calls and 5 clicks from your posts and videos.']);
    for (const part of [
      'Planned 3, approved 2, published 1, missed 1. 1 more post went out outside the plan.', '- Video, video v1: 2 clicks, 1 sign-up, 1 booked call',
      '- Direct or unknown: 1 sign-up, 1 booked call', '- Your LinkedIn profile link: 1 click, 1 sign-up, 0 booked calls',
      'WHAT WORKED\nToo few posts to tell yet: 2 in the last 8 weeks; patterns start at 10.\n', '1 slot planned, 1 open.', '- Tue 7:45 AM: No waiting idea fits Teardown.',
    ]) expect(m.text).toContain(part);
    expect(toneProblems(m, m.quoted)).toEqual([]);
  });

  it('an empty week is a short, honest email', () => {
    const none = input({ published: [], clicks: [], signups: [], snapshots: [], slots: [], nextSlots: [] });
    const m = renderScorecard(buildScorecard(none), none);
    expect(m.text).toContain('0 sign-ups, 0 booked calls and 0 clicks');
    expect(m.text).toContain('No clicks or sign-ups came through a tracked link last week.');
    expect(m.text).toContain('Too few posts to tell yet: 0 in the last 8 weeks; patterns start at 10.');
    expect(m.text).not.toMatch(/Top subject|Top format/);
    expect(m.text).toContain('The planner changed nothing in your weekly grid.');
  });

  describe('the LinkedIn file reminder (Ali, 2026-12-22: "let me know every time I need to get an updated copy")', () => {
    const imported = (captured_on: string, kind: 'post' | 'video' = 'post', source: Snapshot['source'] = 'import') =>
      snap(`i-${captured_on}-${kind}-${source}`, { kind, id: 'p1' }, { source, captured_on, period_days: 7 });
    const mail = (snapshots: Snapshot[]) => renderScorecard(buildScorecard(input({ snapshots })), input());

    it('a file that reaches Sunday is in: the email says through when, and when the next one is due', () => {
      const m = mail([imported('2026-12-16'), imported('2026-12-20')]);
      expect(buildScorecard(input({ snapshots: [imported('2026-12-20')] })).linkedin).toEqual({ last_import: '2026-12-20', covers_week: true });
      expect(m.text).toContain('LINKEDIN NUMBERS\nImpressions and engagement are in through December 20. Next file: after December 27.');
      expect(m.text).not.toContain('are missing');
      expect(toneProblems(m, m.quoted)).toEqual([]);
    });

    it('a file that stops before Sunday asks for the new one, with the steps', () => {
      const m = mail([imported('2026-12-19')]);
      expect(m.text).toContain("Last week's impressions and engagement are missing. The newest file covers through December 19.");
      expect(m.text).toContain('Export it on LinkedIn (Analytics, Post impressions, Export, past 7 days) and import it on Results, link below.');
      expect(toneProblems(m, m.quoted)).toEqual([]);
    });

    it('never imported says so; typed-in numbers and video numbers are not a LinkedIn file', () => {
      for (const snaps of [[], [imported('2026-12-20', 'post', 'manual')], [imported('2026-12-20', 'video')]]) {
        expect(buildScorecard(input({ snapshots: snaps })).linkedin).toEqual({ last_import: null, covers_week: false });
        expect(mail(snaps).text).toContain('No LinkedIn file has been imported yet.');
      }
    });
  });

  it('a long week names ten and points to Results for the rest', () => {
    const many = Array.from({ length: 13 }, (_, i) => pub('post', `x${i}`));
    const m = renderScorecard(buildScorecard(input({ published: many, clicks: many.map((p, i) => click(`k${i}`, 'offer_post', p.subject.id)), signups: [] })), input());
    expect(m.text.match(/^- Post, /gm)).toHaveLength(10);
    expect(m.text).toContain('- 3 more posts and videos: see Results.');
  });
});

describe('WHAT WORKED (Release 5, W5)', () => {
  /** 5 posts of each kind, scored by tracked clicks only (3 points each), all inside the 8 weeks ending Dec 20. */
  function kinds(scores: Record<string, number>, each = 5, tags: (kind: string) => Partial<Published> = () => ({})): ScorecardInput {
    const posts: Published[] = [];
    const clicks: ClickRow[] = [];
    for (const [kind, score] of Object.entries(scores)) {
      for (let i = 0; i < each; i += 1) {
        const id = `${kind}-${i}`;
        posts.push(pub('post', id, { post_kind: kind, pillar: null, format: null, published_at: '2026-12-01T18:00:00.000Z', ...tags(kind) }));
        for (let k = 0; k < score / 3; k += 1) clicks.push(click(`${id}-c${k}`, 'offer_post', id, '2026-12-02T18:00:00.000Z'));
      }
    }
    return input({ published: posts, clicks, signups: [], snapshots: [] });
  }
  const what = (i: ScorecardInput) => { const t = renderScorecard(buildScorecard(i), i).text; return t.slice(t.indexOf('WHAT WORKED\n') + 12, t.indexOf('\n\nTHIS WEEK')).split('\n'); };

  it('at most 3 lines: groups that beat the brand first, then those that trail it, each by distance from the median', () => {
    // Brand median of [0 x5, 3 x5, 15 x5, 30 x5] = 9. Beat: Role Shift 30 (+21), Workflow teardown 15 (+6). Trail: Other 0 (-9), Class promo 3 (-6).
    expect(what(kinds({ other: 0, class_promo: 3, teardown: 15, role_shift: 30 }))).toEqual([
      'Role Shift posts: median score 30 vs brand median 9, 5 posts.',
      'Workflow teardown posts: median score 15 vs brand median 9, 5 posts.',
      'Other posts: median score 0 vs brand median 9, 5 posts.',
    ]);
  });

  it('9 posts is still too few; a (pillar, source) group orders the planner and is never a line', () => {
    expect(what(kinds({ role_shift: 30, other: 0, teardown: 3 }, 3))).toEqual([tooFewLine(9)]);
    const tagged = kinds({ role_shift: 30, other: 0 }, 5, (k) => (k === 'role_shift' ? { pillar: 'build', source: 'composer' } : {}));
    expect(what(tagged)).toEqual([
      'The Build pillar: median score 30 vs brand median 15, 5 posts.',
      'Role Shift posts: median score 30 vs brand median 15, 5 posts.',
      'Other posts: median score 0 vs brand median 15, 5 posts.',
    ]);
  });

  it('enough posts but nothing scored, or nothing that stands out, says so plainly', () => {
    expect(what(kinds({ other: 0, role_shift: 0 }))).toEqual(['No post has scored yet in the last 8 weeks, so there is nothing to compare.']);
    expect(what(kinds({ other: 6, role_shift: 9 }))).toEqual(['No kind of post, pillar or format stands out from the rest yet.']);
  });

  it('counts the grid changes waiting for Ali, and leaves the line out when there are none', () => {
    expect(what(input({ pending: { n: 2, rows: ['g1', 'g2'] } }))).toEqual([tooFewLine(2), 'Waiting for you: 2 grid changes, on Results.']);
    expect(what(input({ pending: { n: 1, rows: ['g1'] } }))[1]).toBe('Waiting for you: 1 grid change, on Results.');
    expect(what(input())).toEqual([tooFewLine(2)]);
  });

  it('an evaluation that fails shows "Not available this week." and the rest of the email still renders', () => {
    const err = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const odd = input({ weekStart: '2026-12-15' }); // not a Monday: evaluate refuses it
    const card = buildScorecard(odd);
    expect(card.whats_working).toMatchObject({ available: false, error_class: 'RangeError' });
    expect(what(odd)).toEqual([NOT_AVAILABLE]);
    // Never silent: one structured line with the class and where it happened.
    const logged = err.mock.calls.map((c) => JSON.parse(String(c[0])));
    expect(logged).toContainEqual(expect.objectContaining({ event: 'brand_whats_working_evaluate_failed', error_class: 'RangeError', context: expect.objectContaining({ where: 'scorecard', week: '2026-12-15' }) }));
    err.mockRestore();
  });

  it('every kind label and every fixed sentence passes the tone rules, so a label can never get the whole email refused', () => {
    const sentences = [
      ...POST_KINDS.map((k) => `${groupName({ dimension: 'post_kind', value: k.key })}: median score 1 vs brand median 1, 5 posts.`),
      groupName({ dimension: 'pillar', value: 'proof_offer' }), groupName({ dimension: 'format', value: 'multi_image' }),
      tooFewLine(0), tooFewLine(9), waitingLine(1), waitingLine(3), NOT_AVAILABLE,
    ];
    for (const text of sentences) expect([text, toneProblems({ subject: 'Scorecard', text })]).toEqual([text, []]);
  });
});

function job(now: string, over: Partial<ScorecardDeps> = {}) {
  const rows = new Map<string, unknown>();
  const ledger = new Set<string>();
  const mails: Array<{ to: string; subject: string; text: string }> = [];
  const deps: ScorecardDeps = {
    now: () => new Date(now),
    programs: async () => [{ id: 'p', tenant_id: 't', brand_id: BRAND, updated_at: '', fields: { enabled: true, approver_admin_id: 'a1' } }],
    brandName: async () => 'Split the Work',
    alreadySent: async (b, w) => rows.has(`${b}|${w}`),
    read: jest.fn(async () => input()),
    record: jest.fn(async (r) => { rows.set(`${r.brandId}|${r.weekStart}`, r); }),
    recipientFor: async () => ({ email: 'approver@example.com' }),
    killSwitch: async () => false,
    sendOnce: async (id, send): Promise<SendOnceResult> => {
      const key = `${id.recipient}|${id.subject}|${id.businessEventId}`;
      if (ledger.has(key)) return { outcome: 'skipped', reason: 'already_sent', idempotencyKey: key };
      const r = await send();
      if (r.ok) ledger.add(key);
      return r.ok ? { outcome: 'sent', ledgerId: 'l', idempotencyKey: key, messageId: r.messageId }
        : { outcome: 'failed', ledgerId: 'l', idempotencyKey: key, errorClass: r.errorClass ?? 'X', error: r.error ?? '' };
    },
    sendMail: jest.fn(async (m) => { mails.push(m); return { messageId: 'm1' }; }),
    appUrl: () => 'https://app.example', log: () => undefined, ...over,
  };
  return { deps, rows, mails };
}
const MONDAY_7 = '2026-12-21T13:00:00Z';

describe('Monday at 7:00 AM Central', () => {
  it('sends last week once, however often it runs, and keeps the numbers with their rows', async () => {
    const j = job(MONDAY_7);
    expect(await runScorecard(j.deps)).toEqual([{ brand_id: BRAND, week_start: WEEK, outcome: 'sent' }]);
    expect(await runScorecard(j.deps)).toEqual([{ brand_id: BRAND, week_start: WEEK, outcome: 'already_sent' }]);
    expect(j.mails).toHaveLength(1);
    expect(j.mails[0].to).toBe('approver@example.com');
    expect(j.mails[0].text).toContain(resultsUrl('https://app.example', BRAND));
    expect(j.rows.get(`${BRAND}|${WEEK}`)).toMatchObject({ messageRef: 'm1', numbers: { plan: { planned: { rows: ['s-pub', 's-appr', 's-miss'] } } } });
    expect(j.rows.get(`${BRAND}|${WEEK}`)).toMatchObject({ numbers: { whats_working: { available: true, week: WEEK, window: { n: 2 } } } });
  });

  it('the mail ledger alone also stops a second send, when the row could not be written', async () => {
    const j = job(MONDAY_7, { record: jest.fn().mockRejectedValueOnce(new Error('db down')).mockResolvedValue(undefined) });
    expect(await runScorecard(j.deps)).toEqual([expect.objectContaining({ outcome: 'failed' })]);
    expect(await runScorecard(j.deps)).toEqual([expect.objectContaining({ outcome: 'skipped' })]);
    expect(j.mails).toHaveLength(1);
    expect(j.deps.record).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['2026-12-21T12:59:00Z', 'a minute early'], ['2026-12-22T13:00:00Z', 'on a Tuesday'], ['2026-12-21T04:00:00Z', 'on Sunday night in Central'],
  ])('does nothing at %s (%s)', async (now) => {
    const j = job(now);
    expect((await runScorecard(j.deps))[0].outcome).toBe('not_yet');
    expect(j.deps.read).not.toHaveBeenCalled();
  });

  it('a failed send leaves no row, and the next tick sends it', async () => {
    const sendMail = jest.fn().mockRejectedValueOnce(Object.assign(new Error('smtp'), { name: 'TimeoutError' })).mockResolvedValue({ messageId: 'm2' });
    const j = job(MONDAY_7, { sendMail });
    expect((await runScorecard(j.deps))[0]).toMatchObject({ outcome: 'failed', error_class: 'TimeoutError' });
    expect(j.rows.size).toBe(0);
    expect((await runScorecard(j.deps))[0].outcome).toBe('sent');
  });

  it('holds under the kill switch, skips a paused brand, and one brand failing does not stop the next', async () => {
    expect((await runScorecard(job(MONDAY_7, { killSwitch: async () => true }).deps))[0].outcome).toBe('kill_switch');
    const program = (id: string, enabled: boolean) => ({ id, tenant_id: 't', brand_id: id, updated_at: '', fields: { enabled } });
    const read = jest.fn().mockRejectedValueOnce(Object.assign(new Error('x'), { name: 'SequelizeConnectionError' })).mockResolvedValue(input());
    const j = job(MONDAY_7, { programs: async () => [program('off', false), program('bad', true), program('good', true)], read });
    expect((await runScorecard(j.deps)).map((r) => [r.brand_id, r.outcome, r.error_class])).toEqual([
      ['off', 'disabled', undefined], ['bad', 'failed', 'SequelizeConnectionError'], ['good', 'sent', undefined],
    ]);
  });

  it('refuses to send a mail whose own words break the tone rules', async () => {
    const j = job(MONDAY_7, { read: async () => input({ nextSlots: [slot('n', { state: 'open', reason: 'Open — nothing fits' })] }) });
    expect((await runScorecard(j.deps))[0]).toMatchObject({ outcome: 'tone_refused', error_class: 'ContractViolation' });
    expect(j.mails).toHaveLength(0);
  });

  it('the event id names the brand and the week', () => { expect(scorecardEventId(BRAND, WEEK)).toBe(`brand-scorecard:${BRAND}:${WEEK}`); });
});

describe('BE7.4 BREAK: clock changes and the year boundary', () => {
  const clicksIn = (weekStart: string, ats: Record<string, string>) => buildScorecard(input({
    weekStart,
    published: [pub('post', 'p1', { published_at: '2026-09-01T12:00:00.000Z' })],
    clicks: Object.entries(ats).map(([id, at]) => click(id, 'offer_post', 'p1', at)),
    signups: [],
  })).results.rows[0].clicks.rows;

  it('the fall-back week (Nov 1 2026) is 169 hours: Monday 12:00 AM CDT to Monday 12:00 AM CST', () => {
    expect(clicksIn('2026-10-26', {
      before: '2026-10-26T04:59:59.000Z', first: '2026-10-26T05:00:00.000Z', last: '2026-11-02T05:59:59.000Z', after: '2026-11-02T06:00:00.000Z',
    })).toEqual(['first', 'last']);
  });

  it('the spring-forward week (Mar 14 2027) is 167 hours: Monday 12:00 AM CST to Monday 12:00 AM CDT', () => {
    expect(clicksIn('2027-03-08', {
      before: '2027-03-08T05:59:59.000Z', first: '2027-03-08T06:00:00.000Z', last: '2027-03-15T04:59:59.000Z', after: '2027-03-15T05:00:00.000Z',
    })).toEqual(['first', 'last']);
  });

  it('the first Monday of 2027 sends the week of Dec 28 2026, once', async () => {
    const j = job('2027-01-04T13:00:00Z');
    expect(await runScorecard(j.deps)).toEqual([{ brand_id: BRAND, week_start: '2026-12-28', outcome: 'sent' }]);
    expect(await runScorecard(j.deps)).toEqual([{ brand_id: BRAND, week_start: '2026-12-28', outcome: 'already_sent' }]);
    expect(j.mails).toHaveLength(1);
  });

  it('the Monday after the clocks fall back still sends the week before (CST 7:00 AM is 13:00Z)', async () => {
    const j = job('2026-11-02T13:00:00Z');
    expect(await runScorecard(j.deps)).toEqual([{ brand_id: BRAND, week_start: '2026-10-26', outcome: 'sent' }]);
  });
});
