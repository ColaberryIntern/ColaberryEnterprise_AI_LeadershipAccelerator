import profile from '../seedData/brand_profile.json';
import weeklySlots from '../seedData/weekly_slots.json';
import { runMondaySession, type SessionInputs, type SessionRef, type SessionSource } from '../ideaSources/mondaySession';
import { assignClipRoles, planSixPack, sixPackNote, sixPackStatus, type SessionClip } from '../ideaSources/mondaySixPack';
import { placeSixPack, sixPackTargets } from '../ideaSources/sixPackPlacement';
import type { PlanIdea } from '../planner';
import type { SlotGridProgram } from '../slotGrid';
import { BRAND, harness } from './fixtures/ideaFakes';
import { memoryPlan } from './fixtures/planFakes';
import type { ProgramView } from '../programStore';

/** BE5.4 (BCE-07): one Monday session feeds six posts, placed by Tuesday 6:00 AM Central, or a note names the gap. */

beforeEach(() => jest.spyOn(console, 'log').mockImplementation(() => undefined));
afterEach(() => jest.restoreAllMocks());

const SESSION: SessionRef = { id: 's-1214', title: 'Agents for operations', session_date: '2026-12-14' };
const NEXT: SessionRef = { id: 's-1221', title: 'The approval step', session_date: '2026-12-21' };
const TUE_5AM = new Date('2026-12-15T11:00:00Z'); // Tuesday 15 Dec, 5:00 AM Central
const TUE_6AM = new Date('2026-12-15T12:00:00Z');

const FULL: SessionInputs = {
  topic: { title: 'The step nobody drew', spin: null },
  recap: { headline: 'Recap', ideas: [{ title: 'Draw three boxes', text: 'Person, agent, hand-off.' }], quote: 'The third box is where rework hides.' },
  moments: [
    { id: 'm-demo', kind: 'demo', note: 'It files the form', slideIndex: 5, slideTitle: null },
    { id: 'm-quote', kind: 'quote', note: 'Rework hides in the hand-off', slideIndex: 2, slideTitle: null },
    { id: 'm-note', kind: 'note', note: 'Ali approves the over-limit case', slideIndex: 4, slideTitle: null },
  ],
};
const NEXT_INPUTS: SessionInputs = { topic: { title: 'Who signs off?', spin: 'Approval steps that do not slow you down.' }, recap: null, moments: [] };
const CLIPS: SessionClip[] = [
  { id: 'c2', start_ms: 600_000, end_ms: 660_000, hook: 'Watch the agent file it', problem: 'Forms re-keyed by hand' },
  { id: 'c1', start_ms: 120_000, end_ms: 170_000, hook: 'The hand-off nobody drew', problem: 'Rework at hand-offs' },
];

const source = (inputs: SessionInputs, opts: { next?: boolean; clips?: SessionClip[] } = {}): SessionSource => ({
  sessionOn: async (m) => (m === SESSION.session_date ? SESSION : m === NEXT.session_date && opts.next !== false ? NEXT : null),
  inputs: async (id) => (id === SESSION.id ? inputs : NEXT_INPUTS),
  clips: async () => opts.clips ?? [],
});

const program = (): ProgramView => ({
  id: 'p', tenant_id: 't-1', brand_id: BRAND, updated_at: TUE_5AM.toISOString(),
  fields: { enabled: true, daily_ai_cap_usd: 5, pillars: profile.pillars, slot_grid: { slot_times_local: weeklySlots.slot_times_local, slots: weeklySlots.slots } },
});

function world(now = TUE_5AM) {
  const h = harness(undefined, now);
  const ideasOf = async (brandId: string): Promise<PlanIdea[]> => h.ideas.rows
    .filter((r) => r.brand_id === brandId && !r.meta.note && r.meta.state === 'new')
    .map((r) => ({ id: r.id, source: r.meta.source, source_ref: r.meta.source_ref, pillar: r.meta.pillar, created_at: r.created_at, six_role: r.meta.six_role ?? null }));
  const plan = memoryPlan(ideasOf, () => now);
  const run = async (src: SessionSource) => {
    const report = await runMondaySession(program(), '2026-12-15', src, h.deps);
    const six = await placeSixPack(program(), report, { planner: plan.deps([program()]), inbox: h.deps });
    return { report, six };
  };
  const at = (date: string, key: string) => plan.rows.find((r) => r.local_date === date && r.slot_key === key);
  const ideaRef = (id: string | null | undefined) => h.ideas.rows.find((r) => r.id === id)?.meta.source_ref;
  return { h, plan, run, at, ideaRef };
}

describe('assignClipRoles', () => {
  it('control is the moment where a person decides; result is the demo; hook is the quote', () => {
    const r = assignClipRoles(FULL.moments);
    expect([r.clip_hook?.id, r.clip_control?.id, r.clip_result?.id]).toEqual(['m-quote', 'm-note', 'm-demo']);
  });
  it('a note about a person approving is the control clip even when it is not the leftover', () => {
    const r = assignClipRoles([
      { id: 'x', kind: 'note', note: 'nice line', slideIndex: 1, slideTitle: null },
      { id: 'y', kind: 'note', note: 'Ali approves the over-limit case', slideIndex: 2, slideTitle: null },
      { id: 'z', kind: 'quote', note: null, slideIndex: 3, slideTitle: null },
    ]);
    expect([r.clip_hook?.id, r.clip_control?.id, r.clip_result?.id]).toEqual(['z', 'y', 'x']);
  });

  it('roles with no matching kind take the remaining moments in marked order', () => {
    const r = assignClipRoles([{ id: 'a', kind: 'clip', note: null, slideIndex: 1, slideTitle: null }, { id: 'b', kind: 'note', note: 'nice line', slideIndex: 2, slideTitle: null }]);
    expect([r.clip_hook?.id, r.clip_control?.id, r.clip_result?.id]).toEqual(['a', 'b', undefined]);
  });
});

describe('a full session', () => {
  it('six ideas, each tagged with its role; by Tuesday 6:00 AM the five of this week are in their slots and the promo waits for next week', async () => {
    const w = world();
    const { report, six } = await w.run(source(FULL));
    expect(report.six?.missing).toEqual([]);
    expect(Object.keys(report.six!.ideas).sort()).toEqual(['clip_control', 'clip_hook', 'clip_result', 'promo', 'recap', 'teaser']);
    expect(w.ideaRef(report.six!.ideas.promo)).toBe('s-1221:six:promo');
    expect(w.ideaRef(report.six!.ideas.clip_control)).toBe('s-1214:moment:m-note');
    expect(six!.rows.map((r) => `${r.role}:${r.status}`)).toEqual([
      'recap:placed', 'clip_hook:placed', 'clip_control:placed', 'clip_result:placed', 'teaser:placed', 'promo:waiting',
    ]);
    expect(six!.note).toBe(false);
    // each slot holds exactly its role's idea, and it was placed before 6:00 AM
    expect(w.at('2026-12-16', 'pm')?.idea_item_id).toBe(report.six!.ideas.clip_control);
    expect(w.at('2026-12-18', 'pm')?.idea_item_id).toBe(report.six!.ideas.clip_result);
    expect(TUE_5AM.getTime()).toBeLessThan(TUE_6AM.getTime());
    expect(w.h.ideas.rows.some((r) => r.meta.note)).toBe(false);
  });

  it('run twice: no new idea, no slot changes, still no note', async () => {
    const w = world();
    await w.run(source(FULL));
    const ideas = w.h.ideas.rows.length;
    const slots = JSON.stringify(w.plan.rows);
    const { report, six } = await w.run(source(FULL));
    expect(report.created).toBe(0);
    expect(w.h.ideas.rows).toHaveLength(ideas);
    expect(JSON.stringify(w.plan.rows)).toBe(slots);
    expect(six!.note).toBe(false);
  });
});

describe('a partial session', () => {
  it('one marked moment and no next class: transcript clips fill the clip roles (lower confidence), the note names the promo', async () => {
    const w = world();
    const one = { ...FULL, moments: [FULL.moments[1]] };
    const { report, six } = await w.run(source(one, { next: false, clips: CLIPS }));
    expect(w.ideaRef(report.six!.ideas.clip_hook)).toBe('s-1214:moment:m-quote');
    expect(w.ideaRef(report.six!.ideas.clip_control)).toBe('s-1214:clip:c1'); // earliest transcript clip first
    expect(w.ideaRef(report.six!.ideas.clip_result)).toBe('s-1214:clip:c2');
    expect(w.h.ideas.rows.find((r) => r.id === report.six!.ideas.clip_control)?.body).toMatch(/2:00 to 2:50 \(suggested from the transcript, lower confidence\)/);
    expect(report.six!.missing).toEqual([{ role: 'promo', why: 'no Weekly Live class is set for next Monday' }]);
    const note = w.h.ideas.rows.find((r) => r.meta.note)!;
    expect(note.meta.source_ref).toBe('s-1214:sixpack');
    expect(note.title).toBe('Six-pack for Monday 2026-12-14: 5 of 6 ready. Missing: promo');
    expect(note.body).toBe('- promo: no Weekly Live class is set for next Monday');
    expect(six!.rows.find((r) => r.role === 'teaser')?.status).toBe('placed'); // the open question still goes out
  });

  it('no recap and no moments or clips: the note names the recap and all three clips; twice is still one note', async () => {
    const w = world();
    const bare = { ...FULL, recap: null, moments: [] };
    await w.run(source(bare));
    await w.run(source(bare));
    const notes = w.h.ideas.rows.filter((r) => r.meta.source_ref === 's-1214:sixpack');
    expect(notes).toHaveLength(1);
    expect(notes[0].title).toBe('Six-pack for Monday 2026-12-14: 2 of 6 ready. Missing: recap, clip: the hook, clip: human in control, clip: the result');
    expect(notes[0].body).toContain('- recap: the class has no recap yet');
    expect(notes[0].body).toContain('- clip: the result: no marked moments and no transcript clips');
  });

  it('a slot Ali already filled with another post is reported as taken, not overwritten', async () => {
    const w = world();
    const taken = (await w.plan.store.create({ tenant_id: 't-1', brand_id: BRAND, local_date: '2026-12-15', slot_key: 'am', scheduled_for: new Date('2026-12-15T13:45:00Z'), pillar: 'build', format: 'multi_image', fallback_format: null, cta_audience: 'business', reason: null }))!;
    Object.assign(w.plan.rows.find((r) => r.id === taken)!, { state: 'approved', idea_item_id: 'other-idea' });
    const { six } = await w.run(source(FULL));
    expect(six!.rows.find((r) => r.role === 'recap')?.status).toBe('taken');
    expect(w.plan.rows.find((r) => r.id === taken)?.idea_item_id).toBe('other-idea');
    expect(w.h.ideas.rows.find((r) => r.meta.note)?.body).toBe('- recap: its 2026-12-15 slot already holds another post');
  });
});

describe('pure pieces', () => {
  it('the six targets are this week\'s five session slots and next Monday\'s promo', () => {
    const t = sixPackTargets(program().fields as unknown as SlotGridProgram, '2026-12-14');
    expect(t.map((x) => `${x.role}@${x.local_date}/${x.slot_key}`)).toEqual([
      'recap@2026-12-15/am', 'clip_hook@2026-12-15/pm', 'clip_control@2026-12-16/pm', 'clip_result@2026-12-18/pm', 'teaser@2026-12-20/pm', 'promo@2026-12-21/pm',
    ]);
  });
  it('a slot whose time passed before the idea reached it is "passed"', () => {
    const rows = sixPackStatus([{ role: 'recap', local_date: '2026-12-15', slot_key: 'am', scheduled_for: new Date('2026-12-15T13:45:00Z') }], [], { recap: 'i1' }, new Date('2026-12-15T14:00:00Z'));
    expect(rows).toEqual([{ role: 'recap', status: 'passed', local_date: '2026-12-15' }]);
    expect(sixPackNote('2026-12-14', rows, [])?.body).toBe('- recap: its 2026-12-15 slot has passed');
  });
  it('planSixPack never invents: no next class and no clips leaves the promo and the clips named', () => {
    const p = planSixPack(SESSION, { ...FULL, moments: [] }, null, []);
    expect(p.missing.map((m) => m.role)).toEqual(['clip_hook', 'clip_control', 'clip_result', 'promo']);
    expect(p.extra.map((e) => e.six_role)).toEqual(['teaser']);
  });
});
