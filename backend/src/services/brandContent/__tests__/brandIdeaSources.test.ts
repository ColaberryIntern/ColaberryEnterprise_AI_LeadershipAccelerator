/**
 * BE3.2 idea sources: the Monday Weekly Live class and shipped work Ali marks. In-memory stores and a
 * fake session source; no database, no network.
 */
import { lastMonday, ideasFrom, runMondaySession, type SessionInputs, type SessionRef, type SessionSource } from '../ideaSources/mondaySession';
import { markShipped, normalizeRef } from '../ideaSources/shippedWork';
import { runBrandIdeaSources } from '../ideaSourcesJob';
import { dismissIdea, listIdeas, suggestableIdeas } from '../ideasInbox';
import { BRAND, harness, program } from './fixtures/ideaFakes';
import { memoryPlan } from './fixtures/planFakes';
import profile from '../seedData/brand_profile.json';
import weeklySlots from '../seedData/weekly_slots.json';

const SESSION: SessionRef = { id: '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d', title: 'Agents for operations', session_date: '2026-12-14' };
const FULL: SessionInputs = {
  topic: { title: 'The step nobody drew', spin: 'Why pilots stall at the hand-off.' },
  recap: { headline: 'Recap', ideas: [{ title: 'Draw three boxes', text: 'Person, agent, hand-off.' }, { title: 'Split before you build', text: '' }], quote: 'The third box is where rework hides.' },
  moments: [
    { id: 'm1', kind: 'quote', note: 'Rework hides in the hand-off', slideIndex: 6, slideTitle: 'The 2 AM test' },
    { id: 'm2', kind: 'demo', note: null, slideIndex: 3, slideTitle: null },
  ],
};
const src = (session: SessionRef | null, inputs: SessionInputs): SessionSource & { asked: string[] } => {
  const asked: string[] = [];
  // A class exists only on its own Monday, so next Monday has none (no promo: BE5.4 six-pack).
  return { asked, sessionOn: async (m) => { asked.push(m); return session && m === session.session_date ? session : null; }, inputs: async () => inputs };
};
const ALI = { adminId: 'a1', email: 'ali@example.test' };
const TUESDAY = '2026-12-15';

beforeEach(() => jest.spyOn(console, 'log').mockImplementation(() => undefined));
afterEach(() => jest.restoreAllMocks());

describe('lastMonday', () => {
  it.each([
    ['2026-12-15', '2026-12-14'], // Tuesday reads yesterday
    ['2026-12-14', '2026-12-07'], // run on a Monday reads the Monday before (that night's class has not happened)
    ['2026-12-20', '2026-12-14'], // Sunday
    ['2027-01-05', '2027-01-04'], // across the year boundary
  ])('%s -> %s', (today, monday) => expect(lastMonday(today)).toBe(monday));
});

describe('a full session', () => {
  it('makes one idea per input, keyed on the session and kind, and no note', async () => {
    const h = harness();
    const report = await runMondaySession(program(), TUESDAY, src(SESSION, FULL), h.deps);
    expect(report).toMatchObject({ monday: '2026-12-14', session_id: SESSION.id, created: 7, existing: 0, missing: [] });
    const refs = h.ideas.rows.map((r) => r.meta.source_ref).sort();
    expect(refs).toEqual([`${SESSION.id}:moment:m1`, `${SESSION.id}:moment:m2`, `${SESSION.id}:quote`, `${SESSION.id}:recap:0`, `${SESSION.id}:recap:1`, `${SESSION.id}:six:teaser`, `${SESSION.id}:topic`]);
    expect(h.ideas.rows.every((r) => r.meta.source === 'monday_session' && !r.meta.note && r.meta.state === 'new')).toBe(true);
    expect(h.ideas.rows.find((r) => r.meta.source_ref?.endsWith(':moment:m2'))?.title).toBe('Demo at slide 4');
  });

  it('run twice: the same ideas, no duplicates', async () => {
    const h = harness();
    await runMondaySession(program(), TUESDAY, src(SESSION, FULL), h.deps);
    const second = await runMondaySession(program(), TUESDAY, src(SESSION, FULL), h.deps);
    expect(second).toMatchObject({ created: 0, existing: 7 });
    expect(h.ideas.rows).toHaveLength(7);
  });

  it('a dismissed session idea is not made again on a re-run', async () => {
    const h = harness();
    await runMondaySession(program(), TUESDAY, src(SESSION, FULL), h.deps);
    const topic = h.ideas.rows.find((r) => r.meta.source_ref === `${SESSION.id}:topic`)!;
    await dismissIdea(program(), topic.id, h.deps);
    await runMondaySession(program(), TUESDAY, src(SESSION, FULL), h.deps);
    expect(h.ideas.rows.filter((r) => r.meta.source_ref === `${SESSION.id}:topic`)).toHaveLength(1);
    expect((await suggestableIdeas(BRAND, h.deps)).map((i) => i.id)).not.toContain(topic.id);
  });
});

describe('missing inputs are named, never guessed', () => {
  it('a session with no recap gets a note listing "recap missing", and no recap ideas', async () => {
    const h = harness();
    const report = await runMondaySession(program(), TUESDAY, src(SESSION, { ...FULL, recap: null }), h.deps);
    expect(report.missing).toEqual(['recap missing']);
    const note = h.ideas.rows.find((r) => r.meta.note)!;
    expect(note.title).toBe('Monday session 2026-12-14: recap missing');
    expect(note.meta.source_ref).toBe(`${SESSION.id}:gaps`);
    expect(h.ideas.rows.some((r) => r.meta.source_ref?.includes(':recap:'))).toBe(false);
  });

  it('nothing at all: one note naming all three; the planner gets only the teaser question (BE5.4)', async () => {
    const h = harness();
    const report = await runMondaySession(program(), TUESDAY, src(SESSION, { topic: null, recap: null, moments: [] }), h.deps);
    expect(report.missing).toEqual(['topic missing', 'recap missing', 'no marked moments']);
    expect(h.ideas.rows).toHaveLength(2);
    expect((await suggestableIdeas(BRAND, h.deps)).map((i) => i.source_ref)).toEqual([`${SESSION.id}:six:teaser`]);
    expect((await listIdeas(BRAND, h.deps)).filter((i) => i.note)).toHaveLength(1);
  });

  it('no class that Monday: one note keyed on the date, no ideas; twice is still one note', async () => {
    const h = harness();
    await runMondaySession(program(), TUESDAY, src(null, FULL), h.deps);
    const again = await runMondaySession(program(), TUESDAY, src(null, FULL), h.deps);
    expect(again).toMatchObject({ session_id: null, missing: ['no Weekly Live class that Monday'] });
    expect(h.ideas.rows).toHaveLength(1);
    expect(h.ideas.rows[0].meta).toMatchObject({ note: true, source_ref: 'monday:2026-12-14:gaps' });
  });

  it('a recap with no quote makes no quote idea', () => {
    const { ideas } = ideasFrom(SESSION, { ...FULL, recap: { ...FULL.recap!, quote: '  ' } });
    expect(ideas.some((i) => i.source_ref.endsWith(':quote'))).toBe(false);
  });
});

describe('the job', () => {
  it('runs only for enabled programs, and one brand failing does not stop the next', async () => {
    const h = harness();
    const grid = { pillars: profile.pillars, slot_grid: { slot_times_local: weeklySlots.slot_times_local, slots: weeklySlots.slots } };
    const enabled = { ...program(), fields: { ...program().fields, ...grid, enabled: true } };
    const off = { ...program(), brand_id: 'off-brand', fields: { ...program().fields, enabled: false } };
    const broken = { ...program(), brand_id: 'broken-brand', fields: { ...program().fields, enabled: true } };
    const source: SessionSource = { sessionOn: async () => SESSION, inputs: async () => FULL };
    const failing = { ...h.deps, ideas: { ...h.deps.ideas, findBySourceRef: async (b: string, r: string) => { if (b === 'broken-brand') throw Object.assign(new Error('db'), { name: 'SequelizeConnectionError' }); return h.deps.ideas.findBySourceRef(b, r); } } };
    const out = await runBrandIdeaSources({ programs: async () => [broken, off, enabled], now: () => new Date('2026-12-15T11:00:00.000Z'), source, inbox: failing, planner: memoryPlan(async () => [], () => new Date('2026-12-15T11:00:00.000Z')).deps() });
    expect(out.today).toBe(TUESDAY);
    expect(out.failed).toEqual([{ brand_id: 'broken-brand', error_class: 'SequelizeConnectionError' }]);
    expect(out.reports.map((r) => r.brand_id)).toEqual([BRAND]);
    expect(out.six.map((r) => r.brand_id)).toEqual([BRAND]);
    expect(h.ideas.rows.every((r) => r.brand_id === BRAND)).toBe(true);
  });
});

describe('shipped work Ali marks', () => {
  it('a mark with a one-line description becomes one idea; marking again is the same idea', async () => {
    const h = harness();
    const first = await markShipped(program(), ALI, { ref: 'https://GitHub.com/org/repo/pull/12/?x=1#top', description: 'Cut intake from 11 steps to 4' }, h.deps);
    const again = await markShipped(program(), ALI, { ref: 'https://github.com/org/repo/pull/12', description: 'Cut intake from 11 steps to 4' }, h.deps);
    expect([first.already, again.already]).toEqual([false, true]);
    expect(first.idea).toMatchObject({ source: 'shipped_work', source_ref: 'shipped:https://github.com/org/repo/pull/12', title: 'Cut intake from 11 steps to 4', note: false });
    expect(first.idea.body).toContain('Shipped: https://GitHub.com/org/repo/pull/12/?x=1#top');
  });

  it('refuses http links, broken links and an empty description', async () => {
    const h = harness();
    await expect(markShipped(program(), ALI, { ref: 'http://x.example/a', description: 'x' }, h.deps)).rejects.toMatchObject({ status: 400 });
    await expect(markShipped(program(), ALI, { ref: 'https://', description: 'x' }, h.deps)).rejects.toMatchObject({ status: 400 });
    await expect(markShipped(program(), ALI, { ref: 'PR-12', description: '  ' }, h.deps)).rejects.toMatchObject({ status: 400 });
    expect(h.ideas.rows).toHaveLength(0);
  });

  it('an id that is not a link is trimmed and lower-cased', () => {
    expect(normalizeRef('  BE-3.1   Ideas ')).toBe('be-3.1 ideas');
  });

  it('unmarked work is ignored: the Monday job never makes a shipped_work idea', async () => {
    const h = harness();
    await runMondaySession(program(), TUESDAY, src(SESSION, FULL), h.deps);
    expect(h.ideas.rows.some((r) => r.meta.source === 'shipped_work')).toBe(false);
  });
});
