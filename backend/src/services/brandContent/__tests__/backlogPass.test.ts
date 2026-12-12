import profile from '../seedData/brand_profile.json';
import weeklySlots from '../seedData/weekly_slots.json';
import {
  businessProblems, gapSlots, lastUsed, pickEvergreen, runBacklogForBrand, runBacklogPass, QUEUE_PER_RUN, REUSE_WINDOW_DAYS,
  type BacklogClip, type BacklogDeps, type BacklogStore, type OpenSlot,
} from '../backlogPass';
import { fits, type PlanIdea } from '../planner';
import type { ProgramView } from '../programStore';
import type { SlotGridProgram } from '../slotGrid';
import { BRAND, harness } from './fixtures/ideaFakes';

/** BE5.4 (BCE-07, R3.7): the backlog pass tags videos by business problem and queues evergreen clips for gaps. */

const NOW = new Date('2026-12-15T11:30:00Z'); // Tuesday 5:30 AM Central
const DAY = 86_400_000;
const program = (over: Record<string, unknown> = {}): ProgramView => ({
  id: 'p', tenant_id: 't-1', brand_id: BRAND, updated_at: NOW.toISOString(),
  fields: { enabled: true, daily_ai_cap_usd: 5, pillars: profile.pillars, slot_grid: { slot_times_local: weeklySlots.slot_times_local, slots: weeklySlots.slots }, ...over },
});
const clip = (id: string, asset: string, over: Partial<BacklogClip> = {}): BacklogClip => ({
  id, asset_id: asset, start_ms: 60_000, end_ms: 120_000, hook: `Hook ${id}`, problem: `Problem of ${asset}`, confidence: 'normal', status: 'suggested',
  asset_title: `Video ${asset}`, asset_created_at: new Date('2026-06-01T00:00:00Z'), session_date: null, ...over,
});
// Open video slots: Sat pm (the Split) and Thu pm (This Week in AI) take backlog clips; the Mon pm promo never does.
const OPEN: OpenSlot[] = [{ local_date: '2026-12-17', slot_key: 'pm' }, { local_date: '2026-12-19', slot_key: 'pm' }, { local_date: '2026-12-21', slot_key: 'pm' }];

function world(clips: BacklogClip[], opts: { untouched?: string[]; open?: OpenSlot[]; suggest?: BacklogDeps['suggest'] } = {}) {
  const h = harness(undefined, NOW);
  const tags = new Map<string, string[]>();
  const suggested: string[] = [];
  const logs: Array<{ event: string; errorClass?: string }> = [];
  const store: BacklogStore = {
    untouched: async (_b, limit) => (opts.untouched ?? []).filter((v) => !suggested.includes(v)).slice(0, limit),
    clips: async () => clips,
    uses: async (b) => h.ideas.rows.filter((r) => r.brand_id === b && r.meta.source === 'backlog').map((r) => ({ source_ref: r.meta.source_ref ?? '', created_at: r.created_at, waiting: r.meta.state === 'new' })),
    tag: async (_b, id, problems) => { if (JSON.stringify(tags.get(id)) === JSON.stringify(problems)) return false; tags.set(id, problems); return true; },
    openVideoSlots: async () => opts.open ?? OPEN,
  };
  const deps: BacklogDeps = {
    store, inbox: h.deps, now: () => NOW,
    suggest: opts.suggest ?? (async (_p, id) => { suggested.push(id); }),
    log: (_l, event, _c, errorClass) => { logs.push({ event, errorClass }); },
  };
  const queued = () => h.ideas.rows.filter((r) => r.meta.source === 'backlog').map((r) => r.meta.source_ref);
  return { h, deps, tags, suggested, logs, queued };
}

beforeEach(() => jest.spyOn(console, 'log').mockImplementation(() => undefined));
afterEach(() => jest.restoreAllMocks());

describe('tagging by business problem', () => {
  it('a video\'s problems are its clips\' problem lines in play order, without repeats, at most 3', () => {
    expect(businessProblems([
      { problem: 'Re-keying forms.', start_ms: 300 }, { problem: 'Late approvals', start_ms: 100 }, { problem: 're-keying forms', start_ms: 400 },
      { problem: 'Lost hand-offs', start_ms: 200 }, { problem: 'Fourth one', start_ms: 500 }, { problem: '  ', start_ms: 50 },
    ])).toEqual(['Late approvals', 'Lost hand-offs', 'Re-keying forms']);
  });
  it('writes the tags once; a second run changes nothing', async () => {
    const w = world([clip('c1', 'v1'), clip('c2', 'v1', { problem: 'Late approvals', start_ms: 30_000 })]);
    expect((await runBacklogForBrand(program(), w.deps)).tagged).toBe(1);
    expect(w.tags.get('v1')).toEqual(['Late approvals', 'Problem of v1']);
    expect((await runBacklogForBrand(program(), w.deps)).tagged).toBe(0);
  });
});

describe('the reuse window', () => {
  it(`a video used in the last ${REUSE_WINDOW_DAYS} days is never queued; one used ${REUSE_WINDOW_DAYS} days ago or more may be`, () => {
    const clips = [clip('a', 'recent'), clip('b', 'old'), clip('c', 'never')];
    const used = new Map([['recent', new Date(NOW.getTime() - 89 * DAY)], ['old', new Date(NOW.getTime() - 90 * DAY)]]);
    expect(pickEvergreen(clips, used, NOW, 5).map((c) => c.asset_id)).toEqual(['never', 'old']); // never-used first
  });
  it('a session recording counts as used on its class date (its six-pack used it)', () => {
    const clips = [clip('a', 'v-session', { session_date: '2026-12-14' }), clip('b', 'v-old', { session_date: '2026-01-05' })];
    expect(pickEvergreen(clips, lastUsed(clips, []), NOW, 5).map((c) => c.asset_id)).toEqual(['v-old']);
  });
  it('a backlog idea made inside the window blocks the same video, through any of its clips', () => {
    const clips = [clip('a', 'v1'), clip('b', 'v1', { start_ms: 200_000 })];
    const used = lastUsed(clips, [{ source_ref: 'backlog:v1:a', created_at: new Date(NOW.getTime() - 10 * DAY), waiting: false }]);
    expect(pickEvergreen(clips, used, NOW, 5)).toEqual([]);
  });
  it('the window comes from the program when set', async () => {
    const w = world([clip('a', 'v1')]);
    await w.h.deps.ideas.create({ tenant_id: 't-1', brand_id: BRAND, title: 'old', body: 'old', actor_admin_id: null, meta: { source: 'backlog', source_ref: 'backlog:v1:z', pillar: null, state: 'used', capture_id: null, audio_key: null, transcription: null, note: false } });
    expect((await runBacklogForBrand(program({ reuse_window_days: 0 }), w.deps)).queued).toBe(1);
  });
});

describe('queueing for gaps', () => {
  it('one clip per open slot a backlog clip may take (never the promo), one per video, accepted and normal confidence first', async () => {
    const w = world([
      clip('v1-low', 'v1', { confidence: 'lower', start_ms: 10_000 }), clip('v1-acc', 'v1', { status: 'accepted', start_ms: 90_000 }),
      clip('v2-a', 'v2'), clip('v3-a', 'v3'),
    ]);
    const r = await runBacklogForBrand(program(), w.deps);
    expect(r).toMatchObject({ gaps: 2, waiting: 0, queued: 2 });
    expect(w.queued()).toEqual(['backlog:v1:v1-acc', 'backlog:v2:v2-a']);
    expect(w.h.ideas.rows.find((x) => x.meta.source_ref === 'backlog:v1:v1-acc')?.body).toMatch(/^Evergreen clip from "Video v1", 1:30 to 2:00\./);
  });
  it('run twice the same day: nothing new (the waiting ideas cover the gaps)', async () => {
    const w = world([clip('a', 'v1'), clip('b', 'v2'), clip('c', 'v3')]);
    await runBacklogForBrand(program(), w.deps);
    const again = await runBacklogForBrand(program(), w.deps);
    expect(again).toMatchObject({ waiting: 2, queued: 0 });
    expect(w.queued()).toHaveLength(2);
  });
  it('picks a different business problem for each gap before repeating one', () => {
    const clips = [clip('a', 'v1', { problem: 'Forms' }), clip('b', 'v2', { problem: 'Forms' }), clip('c', 'v3', { problem: 'Approvals' })];
    expect(pickEvergreen(clips, new Map(), NOW, 2).map((c) => c.problem)).toEqual(['Forms', 'Approvals']);
  });
  it(`never more than ${QUEUE_PER_RUN} a run, and nothing with no gap`, () => {
    const many = ['v1', 'v2', 'v3', 'v4', 'v5'].map((v) => clip(`c-${v}`, v, { problem: v }));
    expect(pickEvergreen(many, new Map(), NOW, QUEUE_PER_RUN)).toHaveLength(QUEUE_PER_RUN);
    expect(pickEvergreen(many, new Map(), NOW, 0)).toEqual([]);
  });
  it('the promo, recap and teaser slots are not gaps', () => {
    const fields = program().fields as unknown as SlotGridProgram;
    expect(gapSlots([{ local_date: '2026-12-21', slot_key: 'pm' }, { local_date: '2026-12-20', slot_key: 'pm' }, { local_date: '2026-12-19', slot_key: 'pm' }], fields))
      .toEqual([{ local_date: '2026-12-19', slot_key: 'pm' }]);
  });
  it('the planner gives a backlog clip only a video slot, never the promo, and after the session\'s own clip', () => {
    const backlog: PlanIdea = { id: 'b', source: 'backlog', source_ref: 'backlog:v1:a', pillar: null, created_at: NOW };
    expect(fits('series.the_split|series.still_by_hand', 'teardown', backlog, 'video')).toBe('loose');
    expect(fits('monday_session.clip_result', 'proof_offer', backlog, 'video')).toBe('loose');
    expect(fits('monday_session.promo', 'build', backlog, 'video')).toBe(false);
    expect(fits('monday_session.recap', 'build', backlog, 'video')).toBe(false); // even if a program made them video slots
    expect(fits('monday_session.teaser', 'build', backlog, 'video')).toBe(false);
    expect(fits(null, 'pov', backlog, 'text')).toBe(false);
  });
});

describe('suggesting clips for untouched videos', () => {
  it('suggests for videos with a transcript and no clips, at most 2 a run', async () => {
    const w = world([], { untouched: ['v1', 'v2', 'v3'] });
    expect((await runBacklogForBrand(program(), w.deps)).suggested).toBe(2);
    expect(w.suggested).toEqual(['v1', 'v2']);
  });
  it('a failure is logged with its class and the pass goes on; the daily cap stops further suggesting', async () => {
    const capErr = Object.assign(new Error('cap'), { errorClass: 'DailyCapReached' });
    const w = world([clip('a', 'v9')], { untouched: ['v1', 'v2'], suggest: async () => { throw capErr; } });
    const r = await runBacklogForBrand(program(), w.deps);
    expect(r.suggest_failed).toEqual([{ video_id: 'v1', error_class: 'DailyCapReached' }]);
    expect(r.queued).toBe(1); // queueing still ran
    expect(w.logs).toContainEqual({ event: 'brand_backlog_suggest_failed', errorClass: 'DailyCapReached' });
  });
});

describe('every brand', () => {
  it('runs only enabled programs; one brand failing does not stop the next', async () => {
    const w = world([clip('a', 'v1')]);
    const broken = { ...program(), brand_id: 'broken' };
    const off = { ...program({ enabled: false }), brand_id: 'off' };
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const store = { ...w.deps.store, clips: async (b: string) => { if (b === 'broken') throw Object.assign(new Error('db'), { name: 'SequelizeConnectionError' }); return [clip('a', 'v1')]; } };
    const out = await runBacklogPass({ ...w.deps, store, programs: async () => [broken, off, program()] });
    expect(out.failed).toEqual([{ brand_id: 'broken', error_class: 'SequelizeConnectionError' }]);
    expect(out.reports.map((r) => r.brand_id)).toEqual([BRAND]);
    expect(out.queued).toBe(1);
  });
});
