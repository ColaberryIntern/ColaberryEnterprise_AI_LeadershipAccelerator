import { buildSeedPlan } from '../brandContentSeedPlan';
import { mixGuard, type PlannedPost } from '../mixGuard';
import { slotGrid } from '../slotGrid';

/** BE1.3: at most 3 offer posts of 14, pillar caps from the profile, one call to action per post. */
const program = buildSeedPlan().program;
const grid = slotGrid(buildSeedPlan().program, '2026-12-14');

/** The kit's default week, with `offers` of its posts marked as offer posts. */
const weekWith = (offers: number): PlannedPost[] => grid.map((s, i) => ({
  slot: `${s.day}/${s.slot_key}`, pillar: s.pillar, isOffer: i < offers, ctas: s.cta_audience && s.cta_audience !== 'none' ? [s.cta_audience] : [],
}));

describe('BE1.3 mixGuard', () => {
  it('the kit default week is inside every cap', () => {
    const r = mixGuard(weekWith(0), program);
    expect(r.problems).toEqual([]);
    expect(r.ok).toBe(true);
    expect(Object.values(r.pillarCounts).reduce((a, b) => a + b, 0)).toBe(14);
  });

  it('offer cap at the boundary: 3 passes, 4 is flagged with the count', () => {
    expect(mixGuard(weekWith(3), program).ok).toBe(true);
    const four = mixGuard(weekWith(4), program);
    expect(four.ok).toBe(false);
    expect(four.offerPosts).toBe(4);
    expect(four.problems).toEqual([{ rule: 'offer_cap', message: '4 offer posts this week; the cap is 3.' }]);
    expect(four.lines[0]).toBe('Offer posts: 4 of 14 (cap 3) - OVER');
  });

  it('a pillar over its cap is flagged; under its minimum is a note, not a failure', () => {
    const plan = weekWith(0).map((p) => (p.pillar === 'build' ? { ...p, pillar: 'pov' } : p));
    const r = mixGuard(plan, program);
    expect(r.ok).toBe(false);
    expect(r.problems.some((p) => p.rule === 'pillar_cap' && p.message.startsWith('Point of view:'))).toBe(true);
    expect(r.notes.some((n) => n.startsWith('Build: 0 posts'))).toBe(true);
  });

  it('pillar cap at the boundary: at the max passes, max + 1 fails', () => {
    const plan = weekWith(0);
    const i = plan.findIndex((p) => p.pillar === 'build');
    expect(mixGuard(plan, program).pillarCounts.pov).toBe(2);
    plan[i] = { ...plan[i], pillar: 'pov' };
    const r = mixGuard(plan, program);
    expect(r.pillarCounts.pov).toBe(3);
    expect(r.problems).toEqual([{ rule: 'pillar_cap', message: 'Point of view: 3 posts; the cap is 2.' }]);
  });

  it('two calls to action in one post are flagged by slot; an unknown pillar is flagged by slot', () => {
    const plan = weekWith(0);
    plan[2] = { ...plan[2], ctas: ['learner', 'business'] };
    plan[3] = { ...plan[3], pillar: 'memes' };
    const r = mixGuard(plan, program);
    expect(r.problems.map((p) => p.rule).sort()).toEqual(['one_cta', 'unknown_pillar']);
    expect(r.problems.find((p) => p.rule === 'one_cta')?.message).toBe('tue/am: 2 calls to action; use one.');
  });

  it('an empty plan is ok, with notes for every pillar that has a minimum; returns every problem, not the first', () => {
    const empty = mixGuard([], program);
    expect(empty.ok).toBe(true);
    expect(empty.notes.length).toBe(program.pillars.filter((p) => p.min_per_week > 0).length);
    const many = mixGuard(weekWith(14).map((p) => ({ ...p, ctas: ['a', 'b'] })), program);
    expect(many.problems.filter((p) => p.rule === 'one_cta')).toHaveLength(14);
    expect(many.problems.some((p) => p.rule === 'offer_cap')).toBe(true);
  });
});
