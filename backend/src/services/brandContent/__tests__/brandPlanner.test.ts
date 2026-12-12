import profile from '../seedData/brand_profile.json';
import weeklySlots from '../seedData/weekly_slots.json';
import { fits } from '../planner';
import { nextMonday, planBrandWeek, runBrandPlanner, thisMonday, type PlannerDeps } from '../plannerJob';
import type { ExistingSlot, PlanIdea } from '../planner';
import type { FillPatch, NewSlotRow, PlanStore } from '../plannerStore';
import type { MixReport } from '../mixGuard';
import type { ProgramView } from '../programStore';

/** BE3.3 (BCE-15, BCE-18): the planner on in-memory fakes that enforce the same guards as plannerStore.ts. */

const BRAND = 'b0000000-0000-4000-8000-000000000001';
const OTHER = 'b0000000-0000-4000-8000-000000000002';
const FRI_3PM = new Date('2026-12-18T21:00:00Z'); // Friday 18 Dec, 3:00 PM Central
const NEXT_WEEK = '2026-12-21';

function program(brandId = BRAND, over: Record<string, unknown> = {}): ProgramView {
  return {
    id: `p-${brandId}`, tenant_id: 't-1', brand_id: brandId, updated_at: FRI_3PM.toISOString(),
    fields: { pillars: profile.pillars, slot_grid: { slot_times_local: weeklySlots.slot_times_local, slots: weeklySlots.slots }, enabled: true, ...over },
  };
}

interface Row extends ExistingSlot, Omit<NewSlotRow, 'local_date' | 'slot_key'> { mix_report: MixReport | null }

function world() {
  const rows: Row[] = [];
  const ideaState = new Map<string, string>();
  const ideas: PlanIdea[] = [];
  const mixes: MixReport[] = [];
  let n = 0;
  const store: PlanStore = {
    async slots(brandId, dates) {
      return rows.filter((r) => r.brand_id === brandId && dates.includes(r.local_date))
        .map(({ id, local_date, slot_key, state, idea_item_id }) => ({ id, local_date, slot_key, state, idea_item_id }));
    },
    async create(row) {
      if (rows.some((r) => r.brand_id === row.brand_id && r.local_date === row.local_date && r.slot_key === row.slot_key)) return null;
      n += 1;
      rows.push({ ...row, id: `s${n}`, state: 'open', idea_item_id: null, mix_report: null });
      return `s${n}`;
    },
    async fill(brandId, slotId, ideaId, patch: FillPatch) {
      const r = rows.find((x) => x.id === slotId && x.brand_id === brandId);
      if (!r || r.state !== 'open' || ideaState.get(ideaId) !== 'new') return false;
      Object.assign(r, { state: patch.state, format: patch.format, reason: patch.reason, idea_item_id: ideaId });
      ideaState.set(ideaId, 'planned');
      return true;
    },
    async setOpenReason(slotId, reason) {
      const r = rows.find((x) => x.id === slotId);
      if (r && r.state === 'open') r.reason = reason;
    },
    async attachMix(brandId, dates, report) {
      mixes.push(report);
      for (const r of rows) if (r.brand_id === brandId && dates.includes(r.local_date)) r.mix_report = report;
    },
  };
  const add = (id: string, over: Partial<PlanIdea> = {}) => {
    ideas.push({ id, source: 'typed', source_ref: null, pillar: null, created_at: new Date(`2026-12-1${ideas.length}T12:00:00Z`), ...over });
    ideaState.set(id, 'new');
  };
  let now = FRI_3PM;
  const deps = (programs: ProgramView[] = [program()]): PlannerDeps => ({
    programs: async () => programs,
    ideas: async () => ideas.filter((i) => ideaState.get(i.id) === 'new'),
    store, now: () => now,
  });
  return { rows, ideas, ideaState, mixes, store, add, deps, setNow: (d: Date) => { now = d; } };
}

const at = (w: ReturnType<typeof world>, date: string, key: string) => w.rows.find((r) => r.local_date === date && r.slot_key === key);

function fiveIdeas(w: ReturnType<typeof world>) {
  w.add('teardown', { pillar: 'teardown' });
  w.add('recap', { source: 'monday_session', source_ref: 'sess-1:recap:0', pillar: null });
  w.add('pov', { pillar: 'pov' });
  w.add('shipped', { source: 'shipped_work', source_ref: 'shipped:https://example.com/x' });
  w.add('ask', { pillar: 'conversation' });
}

let logSpy: jest.SpyInstance;
let errSpy: jest.SpyInstance;
beforeEach(() => {
  logSpy = jest.spyOn(console, 'log').mockImplementation(() => undefined);
  errSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => { logSpy.mockRestore(); errSpy.mockRestore(); });

describe('week dates', () => {
  it('the weekly run plans the Monday after today; this week starts on the Monday on or before today', () => {
    expect(nextMonday('2026-12-18')).toBe('2026-12-21');
    expect(nextMonday('2026-12-21')).toBe('2026-12-28');
    expect(nextMonday('2026-12-20')).toBe('2026-12-21');
    expect(thisMonday('2026-12-23')).toBe('2026-12-21');
    expect(thisMonday('2026-12-21')).toBe('2026-12-21');
  });
});

describe('weekly run', () => {
  it('a week with 5 ideas: 14 slots created, 5 planned, 9 open and listed for Ali with a reason each', async () => {
    const w = world();
    fiveIdeas(w);
    const res = await runBrandPlanner('weekly', w.deps());
    expect(res.failed).toEqual([]);
    const [week] = res.weeks;
    expect(week).toMatchObject({ week_start: NEXT_WEEK, created: 14, planned: 5, needs_media: 0, kept: 0 });
    expect(week.open).toHaveLength(9);
    expect(week.open.every((o) => o.reason.length > 10)).toBe(true);
    expect(w.rows).toHaveLength(14);
    expect(at(w, '2026-12-21', 'am')).toMatchObject({ state: 'planned', idea_item_id: 'teardown' });
    expect(at(w, '2026-12-22', 'am')).toMatchObject({ state: 'planned', idea_item_id: 'recap' });
    expect(at(w, '2026-12-23', 'am')).toMatchObject({ state: 'planned', idea_item_id: 'pov' });
    expect(at(w, '2026-12-24', 'am')).toMatchObject({ state: 'planned', idea_item_id: 'shipped' });
    expect(at(w, '2026-12-25', 'am')).toMatchObject({ state: 'planned', idea_item_id: 'ask' });
    expect(at(w, '2026-12-21', 'pm')).toMatchObject({ state: 'open', idea_item_id: null });
    expect(at(w, '2026-12-21', 'pm')?.reason).toMatch(/promo/);
    expect([...w.ideaState.values()]).toEqual(['planned', 'planned', 'planned', 'planned', 'planned']);
  });

  it('running twice produces the same plan: no new rows, no changed slot, the second run plans nothing', async () => {
    const w = world();
    fiveIdeas(w);
    await runBrandPlanner('weekly', w.deps());
    const first = JSON.stringify(w.rows.map(({ mix_report: _m, ...r }) => r));
    const res = await runBrandPlanner('weekly', w.deps());
    expect(JSON.stringify(w.rows.map(({ mix_report: _m, ...r }) => r))).toBe(first);
    expect(res.weeks[0]).toMatchObject({ created: 0, planned: 0, kept: 5 });
    expect(res.weeks[0].open).toHaveLength(9);
  });

  it('no ideas: every slot stays open and nothing is generated', async () => {
    const w = world();
    const res = await runBrandPlanner('weekly', w.deps());
    expect(res.weeks[0]).toMatchObject({ created: 14, planned: 0, needs_media: 0 });
    expect(w.rows.every((r) => r.state === 'open' && r.idea_item_id === null && r.reason)).toBe(true);
  });

  it('a video slot without media posts in its fallback format, marked needs media, never empty', async () => {
    const w = world();
    w.add('moment', { source: 'monday_session', source_ref: 'sess-1:moment:m1' });
    const res = await runBrandPlanner('weekly', w.deps());
    expect(res.weeks[0]).toMatchObject({ needs_media: 1, planned: 0 });
    expect(at(w, '2026-12-22', 'pm')).toMatchObject({ state: 'needs_media', format: 'image', idea_item_id: 'moment' });
    expect(at(w, '2026-12-22', 'pm')?.reason).toMatch(/Needs media: posts as image/);
  });

  it('an over-cap plan is flagged: the report says so, is attached to the week, and a warning is logged', async () => {
    const w = world();
    for (const i of [1, 2, 3]) w.add(`m${i}`, { source: 'monday_session', source_ref: `sess-1:moment:m${i}` });
    w.add('r', { source: 'monday_session', source_ref: 'sess-1:recap:0' });
    const tight = program(BRAND, { pillars: profile.pillars.map((p) => (p.key === 'build' ? { ...p, max_per_week: 2 } : p)) });
    const res = await runBrandPlanner('weekly', w.deps([tight]));
    expect(res.weeks[0].mix_ok).toBe(false);
    expect(res.weeks[0].mix_lines.join('\n')).toMatch(/Build: 3 posts; the cap is 2/);
    expect(w.rows.every((r) => r.mix_report && r.mix_report.ok === false)).toBe(true);
    const warn = errSpy.mock.calls.map((c) => JSON.parse(c[0])).find((l) => l.event === 'brand_planner_mix_flagged');
    expect(warn).toMatchObject({ level: 'warn', context: { brand_id: BRAND, week_start: NEXT_WEEK } });
  });

  it('a plan inside the caps carries an ok report and logs no warning', async () => {
    const w = world();
    fiveIdeas(w);
    await runBrandPlanner('weekly', w.deps());
    expect(w.mixes.at(-1)?.ok).toBe(true);
    expect(errSpy.mock.calls.some((c) => String(c[0]).includes('brand_planner_mix_flagged'))).toBe(false);
  });

  it('a slot already approved is never replanned; the idea goes to the next slot it fits', async () => {
    const w = world();
    w.rows.push({
      id: 'approved-1', tenant_id: 't-1', brand_id: BRAND, local_date: '2026-12-21', slot_key: 'am', scheduled_for: new Date('2026-12-21T13:45:00Z'),
      pillar: 'teardown', format: 'document', fallback_format: null, cta_audience: 'business', reason: null, state: 'approved', idea_item_id: 'old', mix_report: null,
    });
    w.add('teardown', { pillar: 'teardown' });
    const res = await runBrandPlanner('weekly', w.deps());
    expect(at(w, '2026-12-21', 'am')).toMatchObject({ id: 'approved-1', state: 'approved', idea_item_id: 'old', reason: null });
    expect(res.weeks[0]).toMatchObject({ kept: 1, created: 13, needs_media: 1 });
    expect(at(w, '2026-12-26', 'pm')).toMatchObject({ state: 'needs_media', idea_item_id: 'teardown', format: 'text' });
  });

  it('a fill that loses a race is counted, not forced: the slot and the idea are left as the winner set them', async () => {
    const w = world();
    w.add('pov', { pillar: 'pov' });
    const d = w.deps();
    d.store = { ...w.store, fill: async () => false };
    const res = await runBrandPlanner('weekly', d);
    expect(res.weeks[0]).toMatchObject({ planned: 0, race_lost: 1 });
    expect(w.ideaState.get('pov')).toBe('new');
    expect(at(w, '2026-12-23', 'am')).toMatchObject({ state: 'open', idea_item_id: null });
  });
});

describe('daily run', () => {
  it('this week: creates and plans only slots still ahead; next week is not started before the weekly run', async () => {
    const w = world();
    w.setNow(new Date('2026-12-23T16:00:00Z')); // Wednesday 10:00 AM Central: Mon, Tue and Wed am are past
    w.add('ask', { pillar: 'conversation' });
    const res = await runBrandPlanner('daily', w.deps());
    expect(res.weeks.map((x) => x.week_start)).toEqual(['2026-12-21', '2026-12-28']);
    expect(res.weeks[0]).toMatchObject({ created: 9, planned: 1 });
    expect(res.weeks[1]).toMatchObject({ created: 0, planned: 0 });
    expect(w.rows.some((r) => r.local_date < '2026-12-23' || (r.local_date === '2026-12-23' && r.slot_key === 'am'))).toBe(false);
    expect(at(w, '2026-12-25', 'am')).toMatchObject({ state: 'planned', idea_item_id: 'ask' });
  });

  it('fills an open slot of next week once the weekly plan exists, without touching planned ones', async () => {
    const w = world();
    await runBrandPlanner('weekly', w.deps());
    w.add('news', { pillar: 'news' });
    w.setNow(new Date('2026-12-19T11:30:00Z')); // Saturday 5:30 AM Central
    const res = await runBrandPlanner('daily', w.deps());
    const next = res.weeks.find((x) => x.week_start === NEXT_WEEK);
    expect(next).toMatchObject({ created: 0, needs_media: 1 });
    expect(at(w, '2026-12-24', 'pm')).toMatchObject({ state: 'needs_media', idea_item_id: 'news', format: 'text' });
    expect(w.rows.filter((r) => r.local_date >= NEXT_WEEK && r.state !== 'open')).toHaveLength(1);
  });
});

describe('job isolation and the switch', () => {
  it('every log line of one run carries the same correlation id', async () => {
    const w = world();
    w.add('pov', { pillar: 'pov' });
    await runBrandPlanner('daily', { ...w.deps(), correlationId: () => 'run-123' });
    const lines = [...logSpy.mock.calls, ...errSpy.mock.calls].map((c) => JSON.parse(c[0]));
    expect(lines.length).toBeGreaterThanOrEqual(3);
    expect(lines.every((l) => l.correlation_id === 'run-123')).toBe(true);
  });

  it('a disabled program is skipped; one brand failing is logged and the next brand still plans', async () => {
    const w = world();
    w.add('pov', { pillar: 'pov' });
    const broken = program(OTHER);
    const d = w.deps([program('b-off', { enabled: false }), broken, program()]);
    const slots = w.store.slots;
    d.store = { ...w.store, slots: async (b, dates) => { if (b === OTHER) throw Object.assign(new Error('db down'), { name: 'SequelizeConnectionError' }); return slots(b, dates); } };
    const res = await runBrandPlanner('weekly', d);
    expect(res.failed).toEqual([{ brand_id: OTHER, error_class: 'SequelizeConnectionError' }]);
    expect(res.weeks.map((x) => x.brand_id)).toEqual([BRAND]);
    expect(w.rows.some((r) => r.brand_id === 'b-off')).toBe(false);
    const failLine = errSpy.mock.calls.map((c) => JSON.parse(c[0])).find((l) => l.event === 'brand_planner_brand_failed');
    expect(failLine).toMatchObject({ outcome: 'failure', error_class: 'SequelizeConnectionError' });
  });

  it('a program with a broken slot grid fails that brand with a named error, not silently', async () => {
    const w = world();
    const bad = program(BRAND, { slot_grid: { slot_times_local: {}, slots: weeklySlots.slots } });
    await expect(planBrandWeek(bad, NEXT_WEEK, true, w.deps())).rejects.toThrow(/no time for slot key/);
  });
});

describe('fits (pure matching)', () => {
  const idea = (over: Partial<PlanIdea>): PlanIdea => ({ id: 'i', source: 'typed', source_ref: null, pillar: null, created_at: FRI_3PM, ...over });
  it('session slots take only their kind of session idea; untagged ideas fit loosely, promo and teaser only from the six-pack', () => {
    expect(fits('monday_session.recap', 'build', idea({ source: 'monday_session', source_ref: 's:quote' }))).toBe('loose');
    expect(fits('monday_session.recap', 'build', idea({ source: 'monday_session', source_ref: 's:moment:1' }))).toBe(false);
    expect(fits('monday_session.clip_hook', 'build', idea({ source: 'monday_session', source_ref: 's:moment:1' }))).toBe('loose');
    expect(fits('monday_session.promo', 'build', idea({ source: 'monday_session', source_ref: 's:topic' }))).toBe(false);
    // BE5.4: a six-pack idea fits exactly its own slot and no other
    expect(fits('monday_session.clip_hook', 'build', idea({ source: 'monday_session', source_ref: 's:moment:1', six_role: 'clip_hook' }))).toBe('exact');
    expect(fits('monday_session.clip_result', 'build', idea({ source: 'monday_session', source_ref: 's:moment:1', six_role: 'clip_hook' }))).toBe(false);
    expect(fits('monday_session.promo', 'build', idea({ source: 'monday_session', source_ref: 'n:six:promo', six_role: 'promo' }))).toBe('exact');
    expect(fits('monday_session.teaser', 'build', idea({ source: 'monday_session', source_ref: 'n:six:promo', six_role: 'promo' }))).toBe(false);
    expect(fits('monday_session.teaser', 'build', idea({ pillar: 'build' }))).toBe(false);
    expect(fits('monday_session.recap', 'build', idea({ pillar: 'build' }))).toBe(false);
  });
  it('shipped-work slots take only marked work; other slots take Ali\'s captures, same pillar before no pillar', () => {
    expect(fits('shipped_work', 'build', idea({ source: 'shipped_work' }))).toBe('exact');
    expect(fits('shipped_work', 'build', idea({ pillar: 'build' }))).toBe(false);
    expect(fits(null, 'pov', idea({ pillar: 'pov' }))).toBe('exact');
    expect(fits(null, 'pov', idea({ pillar: null }))).toBe('loose');
    expect(fits(null, 'pov', idea({ pillar: 'build' }))).toBe(false);
    expect(fits(null, 'pov', idea({ source: 'shipped_work', pillar: 'pov' }))).toBe(false);
  });
  it('a no-pillar idea takes the first slot that no pillar-matched idea wants', async () => {
    const w = world();
    w.add('loose', { pillar: null });
    w.add('pov', { pillar: 'pov' });
    await runBrandPlanner('weekly', w.deps());
    expect(at(w, '2026-12-21', 'am')).toMatchObject({ state: 'planned', idea_item_id: 'loose' });
    expect(at(w, '2026-12-23', 'am')).toMatchObject({ state: 'planned', idea_item_id: 'pov' });
  });

});
