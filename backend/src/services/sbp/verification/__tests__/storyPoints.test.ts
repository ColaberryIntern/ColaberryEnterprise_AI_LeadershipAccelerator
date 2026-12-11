/**
 * storyPoints — one price for a story, shared by the verifier that pays it and
 * the surfaces that show it. Ali, 2026-09-11: "the projects should have points
 * instead of the open button, just like the Classroom." The number on the tile
 * must be the number paid, so it is computed in exactly one place.
 */
const mockGetPublishedPlan = jest.fn();
const mockGetBudgetPerUnitXp = jest.fn();
jest.mock('../../planStore', () => ({
  getPublishedPlan: (...a: any[]) => mockGetPublishedPlan(...a),
}));
jest.mock('../../../progression/pointsConfigService', () => ({
  getBudgetPerUnitXp: (...a: any[]) => mockGetBudgetPerUnitXp(...a),
}));
// Pinned so these cases stay about PRICING. The domain lookup is a real query,
// and left unmocked it would reach for a database and fall back, which would
// pass for the wrong reason. Its own behaviour is tested in
// storyPoints.domainCommandCenter.test.ts.
const mockDomainKeyForProject = jest.fn();
jest.mock('../../../agentDomain/agentDomainCommandCenterForSync', () => ({
  domainKeyForProject: (...a: any[]) => mockDomainKeyForProject(...a),
}));
// The board lookup for STORY-900, pinned for the same reason as the domain one above: it is a
// real query, and left unmocked it would reach for a database, fall back to false, and make the
// SHOW-side tests below pass for the wrong reason.
const mockConnectedDemoMaterializedFor = jest.fn();
jest.mock('../../connectedDemoFlag', () => ({
  connectedDemoMaterializedFor: (...a: any[]) => mockConnectedDemoMaterializedFor(...a),
}));
// The board lookup for STORY-950. Same reason again.
const mockProductDemoMaterializedFor = jest.fn();
jest.mock('../../productDemoFlag', () => ({
  productDemoMaterializedFor: (...a: any[]) => mockProductDemoMaterializedFor(...a),
}));
// The board lookup for the three-surface SHAPE. Pinned for the third time, for the third time's
// reason: unmocked it imports `models/StudentTask`, finds no database, logs a warning and answers
// false — so every three-surface case below would pass by falling back to the old shape, which is
// the exact defect being tested for.
const mockThreeSurfaceMaterializedFor = jest.fn();
jest.mock('../../threeSurfaceShape', () => ({
  threeSurfaceMaterializedFor: (...a: any[]) => mockThreeSurfaceMaterializedFor(...a),
}));

import {
  planStorySpecs,
  storyPointsForProject,
  pointsByStoryId,
  specUnits,
  totalUnits,
  storyPayout,
  THREE_SURFACE_UNITS,
  STORY_XP_KEY,
} from '../storyPoints';
import { COMMAND_CENTER_STORY_ID, COMMAND_CENTER_ACCEPTANCE } from '../../commandCenterStory';
import { threeSurfaceAcceptance, SURFACE_BUILD_ORDER } from '../../threeSurfaceStory';

const PROJECT_ID = '11111111-1111-1111-1111-111111111111';
const plan = (stories: Array<{ id: string; acceptance?: unknown }>) => ({ stories });
const bareSpec = () => ({ id: COMMAND_CENTER_STORY_ID, acceptance: [...COMMAND_CENTER_ACCEPTANCE] });

beforeEach(() => {
  jest.clearAllMocks();
  mockGetBudgetPerUnitXp.mockResolvedValue({ per_unit: 57, budget: 800, reason: null });
  // Not an agent-domain project: the bare Command Center id, as before.
  mockDomainKeyForProject.mockResolvedValue(null);
  // No Connected Demo row by default, so every existing case prices exactly as it did.
  mockConnectedDemoMaterializedFor.mockResolvedValue(false);
  // No Product Demo row by default either: zero exist in production.
  mockProductDemoMaterializedFor.mockResolvedValue(false);
  // Old shape by default, so every existing case prices exactly as it did.
  mockThreeSurfaceMaterializedFor.mockResolvedValue(false);
});

describe('planStorySpecs — the stories that are judged and paid', () => {
  it('is the plan PLUS the Command Center, which the plan never lists', () => {
    const specs = planStorySpecs(plan([{ id: 'STORY-001', acceptance: ['a', 'b'] }, { id: 'STORY-002' }]) as any);
    expect(specs.map((s) => s.id)).toEqual(['STORY-001', 'STORY-002', COMMAND_CENTER_STORY_ID]);
    expect(specs[0].acceptance).toEqual(['a', 'b']);
    expect(specs[1].acceptance).toEqual([]);
    expect(specs[2].acceptance).toEqual([...COMMAND_CENTER_ACCEPTANCE]);
  });

  it('does not append a second STORY-000 when the plan carries its own — the plan is the authority', () => {
    const specs = planStorySpecs(plan([{ id: COMMAND_CENTER_STORY_ID, acceptance: ['mine'] }, { id: 'STORY-001' }]) as any);
    expect(specs.filter((s) => s.id === COMMAND_CENTER_STORY_ID)).toHaveLength(1);
    expect(specs.find((s) => s.id === COMMAND_CENTER_STORY_ID)!.acceptance).toEqual(['mine']);
  });

  it('coerces acceptance to strings and tolerates a plan with no stories', () => {
    expect(planStorySpecs(plan([{ id: 'S', acceptance: [1, 'x'] }]) as any)[0].acceptance).toEqual(['1', 'x']);
    expect(planStorySpecs({ stories: undefined } as any).map((s) => s.id)).toEqual([COMMAND_CENTER_STORY_ID]);
  });
});

/**
 * THE PAY CUT THAT CAME WITH THE REFACTOR.
 *
 * STORY-000 was folded from three board rows into one row covering all three surfaces. The budget
 * is split across the stories the verifier judges, so folding three rows into one divided the same
 * budget by a smaller count: on the measured production median — an 800-point budget and 14 plan
 * stories — one row carrying three surfaces paid 53 where the three rows paid 141.
 *
 * `units` is the fix: credit is attached to the WORK, not to how many rows the work is filed
 * under. Both directions are asserted, because only testing the new shape would leave a regression
 * to the old arithmetic invisible.
 */
describe('planStorySpecs — units, so folding rows does not fold the credit', () => {
  const THREE = plan([{ id: 'STORY-001' }, { id: 'STORY-002' }, { id: 'STORY-003' }]);

  it('leaves every ordinary story at one unit, stated as absent rather than as 1', () => {
    const specs = planStorySpecs(THREE as any);
    expect(specs.filter((s) => s.id !== COMMAND_CENTER_STORY_ID).every((s) => s.units === undefined)).toBe(true);
    expect(totalUnits(specs)).toBe(4);
  });

  it('prices a three-surface STORY-000 at one unit PER SURFACE', () => {
    const specs = planStorySpecs(THREE as any, bareSpec(), false, false, true);
    const cc = specs.find((s) => s.id === COMMAND_CENTER_STORY_ID)!;
    expect(cc.units).toBe(3);
    expect(THREE_SURFACE_UNITS).toBe(3);
    // Derived from the surface list, not written as a literal: a fourth surface must re-price.
    expect(THREE_SURFACE_UNITS).toBe(SURFACE_BUILD_ORDER.length);
    expect(totalUnits(specs)).toBe(6);
  });

  it('raises the units and composes the criteria TOGETHER — neither half alone', () => {
    // Either half on its own is a worse defect than the one being fixed: composed criteria at one
    // unit is the pay cut, and raised units at five criteria pays three surfaces for one.
    const specs = planStorySpecs(THREE as any, bareSpec(), false, false, true);
    const cc = specs.find((s) => s.id === COMMAND_CENTER_STORY_ID)!;
    expect(cc.acceptance).toEqual(threeSurfaceAcceptance());
    expect(cc.acceptance.length).toBeGreaterThan(COMMAND_CENTER_ACCEPTANCE.length);
    expect(cc.units).toBe(3);
  });

  it('keeps a build-specific Command Center spec at one unit — a domain board is not three surfaces', () => {
    // `commandCenterSpecForProject` returns the DOMAIN spec for an agent-domain board, and that
    // spec is a statement about that build. Replacing it would put the checklist and the verifier
    // out of step, and paying it three units would pay for surfaces it never asked for.
    const domain = { id: 'platform.STORY-000', acceptance: ['domain one', 'domain two'] };
    const specs = planStorySpecs(THREE as any, domain, false, false, true);
    const cc = specs.find((s) => s.id === 'platform.STORY-000')!;
    expect(cc.acceptance).toEqual(['domain one', 'domain two']);
    expect(specUnits(cc)).toBe(1);
    expect(totalUnits(specs)).toBe(4);
  });

  it('still suppresses STORY-900 and STORY-950, so the units are not double counted', () => {
    const specs = planStorySpecs(THREE as any, bareSpec(), true, true, true);
    expect(specs.map((s) => s.id)).toEqual(['STORY-001', 'STORY-002', 'STORY-003', COMMAND_CENTER_STORY_ID]);
    // Three surfaces' credit, once: four rows, six units, not seven.
    expect(totalUnits(specs)).toBe(6);
  });
});

describe('specUnits / totalUnits / storyPayout — the arithmetic, isolated', () => {
  it('treats absent, zero, negative, fractional and junk as ONE unit', () => {
    // A 0 would divide the budget by a smaller count, overpaying every other story on the build
    // while paying nothing for this one, so it is clamped rather than trusted.
    expect(specUnits({})).toBe(1);
    expect(specUnits({ units: undefined })).toBe(1);
    expect(specUnits({ units: 0 })).toBe(1);
    expect(specUnits({ units: -4 })).toBe(1);
    expect(specUnits({ units: 0.4 })).toBe(1);
    expect(specUnits({ units: NaN })).toBe(1);
    expect(specUnits({ units: Number.POSITIVE_INFINITY })).toBe(1);
    expect(specUnits({ units: 'three' as unknown as number })).toBe(1);
  });

  it('rounds a fraction to the nearest whole unit at or above one', () => {
    expect(specUnits({ units: 2.6 })).toBe(3);
    expect(specUnits({ units: 3 })).toBe(3);
  });

  it('sums units, not rows', () => {
    expect(totalUnits([{}, {}, { units: 3 }])).toBe(5);
    expect(totalUnits([])).toBe(0);
  });

  it('multiplies the per-unit rate by the units, and by nothing else', () => {
    expect(storyPayout(47, {})).toBe(47);
    expect(storyPayout(47, { units: 3 })).toBe(141);
    expect(storyPayout(0, { units: 3 })).toBe(0);
  });
});

describe('storyPointsForProject — the rate the verifier pays, priced for display', () => {
  it('divides the budget by the SAME count the verifier uses: plan stories + STORY-000', async () => {
    mockGetPublishedPlan.mockResolvedValue({ plan: plan([{ id: 'STORY-001' }, { id: 'STORY-002' }]) });
    const sp = (await storyPointsForProject(PROJECT_ID))!;
    expect(mockGetBudgetPerUnitXp).toHaveBeenCalledWith(STORY_XP_KEY, 3);
    expect(sp.per_unit).toBe(57);
    expect(sp.stories_in_plan).toBe(3);
    expect(sp.units_total).toBe(3);
    expect(sp.story_ids).toEqual(new Set(['STORY-001', 'STORY-002', COMMAND_CENTER_STORY_ID]));
    expect([...sp.points_by_story.entries()]).toEqual([
      ['STORY-001', 57], ['STORY-002', 57], [COMMAND_CENTER_STORY_ID, 57],
    ]);
  });

  it('is null with no published plan — there is nothing to price', async () => {
    mockGetPublishedPlan.mockResolvedValue(null);
    expect(await storyPointsForProject(PROJECT_ID)).toBeNull();
    expect(mockGetBudgetPerUnitXp).not.toHaveBeenCalled();
  });

  it('carries the budget helper\'s fail-closed 0 rather than inventing a number', async () => {
    mockGetPublishedPlan.mockResolvedValue({ plan: plan([{ id: 'STORY-001' }]) });
    mockGetBudgetPerUnitXp.mockResolvedValue({ per_unit: 0, budget: null, reason: 'no_budget_set' });
    const sp = (await storyPointsForProject(PROJECT_ID))!;
    expect(sp.per_unit).toBe(0);
    // And no "+0 pts" badge anywhere: the map is empty, not full of zeroes.
    expect(sp.points_by_story.size).toBe(0);
  });
});

describe('pointsByStoryId — what the tree mapper reads', () => {
  const sp = (over: Partial<{ per_unit: number; points_by_story: Map<string, number> }> = {}) => ({
    per_unit: 57,
    points_by_story: new Map([['STORY-001', 57], [COMMAND_CENTER_STORY_ID, 57]]),
    story_ids: new Set(['STORY-001', COMMAND_CENTER_STORY_ID]),
    stories_in_plan: 2,
    units_total: 2,
    ...over,
  });

  it('maps every paid story to its price, and nothing else', () => {
    const m = pointsByStoryId(sp());
    expect([...m.entries()]).toEqual([['STORY-001', 57], [COMMAND_CENTER_STORY_ID, 57]]);
    expect(m.get('PREP-1')).toBeUndefined();
  });

  it('is empty for a null plan and for a 0 rate — no "+0 pts" badges anywhere', () => {
    expect(pointsByStoryId(null).size).toBe(0);
    expect(pointsByStoryId(sp({ per_unit: 0 })).size).toBe(0);
  });

  it('returns a COPY, so a consumer cannot mutate the priced map', () => {
    const source = sp();
    pointsByStoryId(source).set('STORY-999', 1);
    expect(source.points_by_story.has('STORY-999')).toBe(false);
  });
});


/**
 * The SHOW side and the PAY side, on the same build.
 *
 * An independent verifier found this gap after the Connected Demo wiring landed in the verifier
 * and the milestone count but not here. The consequence is arithmetic: `getBudgetPerUnitXp`
 * divides the build budget by the number of stories judged, so a build carrying STORY-900 would
 * have been paid `budget / (N + 1)` while the project tree and the Today tile advertised
 * `budget / N` for every story on it, and STORY-900 would have shown no price while being paid
 * one. Both directions are asserted, because only showing the fixed case would leave the
 * regression invisible.
 */
describe('storyPointsForProject prices the SAME stories the verifier judges', () => {
  const FOUR = plan([{ id: 'STORY-001' }, { id: 'STORY-002' }, { id: 'STORY-003' }, { id: 'STORY-004' }]);

  it('counts STORY-900 when the board carries it, and prices it', async () => {
    mockGetPublishedPlan.mockResolvedValue({ plan: FOUR });
    mockConnectedDemoMaterializedFor.mockResolvedValue(true);
    const sp = (await storyPointsForProject(PROJECT_ID))!;
    // Four plan stories + STORY-000 + STORY-900 = the six the verifier grades.
    expect(sp.stories_in_plan).toBe(6);
    expect(mockGetBudgetPerUnitXp).toHaveBeenCalledWith(STORY_XP_KEY, 6);
    // And the demo story is PRICED, not merely counted: an unpriced row is the AF3.9 gap.
    expect(sp.story_ids.has('STORY-900')).toBe(true);
    expect(pointsByStoryId(sp).get('STORY-900')).toBe(sp.per_unit);
  });

  it('does NOT count it when the board does not, so existing builds price exactly as they do now', async () => {
    mockGetPublishedPlan.mockResolvedValue({ plan: FOUR });
    mockConnectedDemoMaterializedFor.mockResolvedValue(false);
    const sp = (await storyPointsForProject(PROJECT_ID))!;
    expect(sp.stories_in_plan).toBe(5);
    expect(mockGetBudgetPerUnitXp).toHaveBeenCalledWith(STORY_XP_KEY, 5);
    expect(sp.story_ids.has('STORY-900')).toBe(false);
    expect(pointsByStoryId(sp).get('STORY-900')).toBeUndefined();
  });

  it('asks the BOARD for this project, not a feature flag', async () => {
    mockGetPublishedPlan.mockResolvedValue({ plan: FOUR });
    await storyPointsForProject(PROJECT_ID);
    expect(mockConnectedDemoMaterializedFor).toHaveBeenCalledWith(PROJECT_ID);
  });

  it('counts and prices STORY-950 when the board carries it — a judged row must be a paid row', async () => {
    // Zero STORY-950 rows exist in production, so this asserts the gap is closed rather than
    // reporting a change in a live price. Before this it was omitted entirely, which is the same
    // defect as the STORY-900 one above: materialized, built, pushed, never graded, never paid.
    mockGetPublishedPlan.mockResolvedValue({ plan: FOUR });
    mockProductDemoMaterializedFor.mockResolvedValue(true);
    const sp = (await storyPointsForProject(PROJECT_ID))!;
    expect(mockProductDemoMaterializedFor).toHaveBeenCalledWith(PROJECT_ID);
    expect(sp.story_ids.has('STORY-950')).toBe(true);
    expect(sp.units_total).toBe(6);
    expect(pointsByStoryId(sp).get('STORY-950')).toBe(sp.per_unit);
  });

  it('prices the same unit count the verifier would, which is the invariant that was broken', async () => {
    // Stated as the comparison rather than as two numbers: the verifier builds its specs with
    // `planStorySpecs(plan, commandCenterSpec, materialized)`, so the show side must land on the
    // same length for the same inputs.
    mockGetPublishedPlan.mockResolvedValue({ plan: FOUR });
    mockConnectedDemoMaterializedFor.mockResolvedValue(true);
    const sp = (await storyPointsForProject(PROJECT_ID))!;
    const verifierSpecs = planStorySpecs(FOUR as any, bareSpec(), true);
    expect(sp.stories_in_plan).toBe(verifierSpecs.length);
    expect(sp.units_total).toBe(totalUnits(verifierSpecs));
    expect([...sp.story_ids].sort()).toEqual(verifierSpecs.map((s) => s.id).sort());
  });
});

/**
 * The same invariant, one shape later — with the measured numbers from production.
 *
 * `points_config` holds an 800-point budget for `project_story_verified`; the median published
 * plan carries 14 stories. Three board rows paid 50 each, so the three surfaces earned 141 of the
 * budget between them (47 x 3 once STORY-000 is three units). Folding them into one row and
 * dividing by the row count paid 53 for all three. That difference is what these cases pin.
 */
describe('storyPointsForProject under the three-surface shape', () => {
  const FOURTEEN = plan(Array.from({ length: 14 }, (_, i) => ({ id: `STORY-${String(i + 1).padStart(3, '0')}` })));

  beforeEach(() => {
    mockGetPublishedPlan.mockResolvedValue({ plan: FOURTEEN });
  });

  it('divides by UNITS, not rows: 14 plan stories plus three surfaces is 17, not 15', async () => {
    mockThreeSurfaceMaterializedFor.mockResolvedValue(true);
    mockGetBudgetPerUnitXp.mockResolvedValue({ per_unit: 47, budget: 800, reason: null });
    const sp = (await storyPointsForProject(PROJECT_ID))!;
    expect(mockGetBudgetPerUnitXp).toHaveBeenCalledWith(STORY_XP_KEY, 17);
    expect(sp.units_total).toBe(17);
    // The row count is still reported honestly: 15 rows, 17 units.
    expect(sp.stories_in_plan).toBe(15);
  });

  it('shows the three-surface story at THREE units of credit, which is the pay cut closed', async () => {
    mockThreeSurfaceMaterializedFor.mockResolvedValue(true);
    mockGetBudgetPerUnitXp.mockResolvedValue({ per_unit: 47, budget: 800, reason: null });
    const sp = (await storyPointsForProject(PROJECT_ID))!;
    expect(sp.points_by_story.get(COMMAND_CENTER_STORY_ID)).toBe(141);
    expect(sp.points_by_story.get('STORY-001')).toBe(47);
    // The regression, named: dividing by rows would have shown 53 for all three surfaces.
    expect(sp.points_by_story.get(COMMAND_CENTER_STORY_ID)).not.toBe(Math.round(800 / 15));
  });

  it('prices the old shape exactly as it does today when the board has not changed', async () => {
    mockThreeSurfaceMaterializedFor.mockResolvedValue(false);
    const sp = (await storyPointsForProject(PROJECT_ID))!;
    expect(mockGetBudgetPerUnitXp).toHaveBeenCalledWith(STORY_XP_KEY, 15);
    expect(sp.units_total).toBe(15);
    expect(sp.points_by_story.get(COMMAND_CENTER_STORY_ID)).toBe(57);
  });

  it('asks the BOARD ROW for the shape, with the RESOLVED story id, never the env flag', async () => {
    // A row written in the new shape must keep being priced in it after the rollout narrows, and
    // an agent-domain board must be asked about the id it actually carries. Both come from
    // passing the resolved spec's id rather than the bare constant.
    await storyPointsForProject(PROJECT_ID);
    expect(mockThreeSurfaceMaterializedFor).toHaveBeenCalledWith(PROJECT_ID, COMMAND_CENTER_STORY_ID);
  });

  it('keeps the show side and the pay side on the same arithmetic', async () => {
    mockThreeSurfaceMaterializedFor.mockResolvedValue(true);
    mockGetBudgetPerUnitXp.mockResolvedValue({ per_unit: 47, budget: 800, reason: null });
    const sp = (await storyPointsForProject(PROJECT_ID))!;
    // What the verifier builds for the same build, from the same function.
    const verifierSpecs = planStorySpecs(FOURTEEN as any, bareSpec(), false, false, true);
    expect(sp.units_total).toBe(totalUnits(verifierSpecs));
    for (const spec of verifierSpecs) {
      expect(sp.points_by_story.get(spec.id)).toBe(storyPayout(47, spec));
    }
  });
});
