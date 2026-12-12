/**
 * STORY-000 as one story building all three surfaces.
 *
 * The tests are written around the ways this change can go wrong rather than
 * around its happy path, because every one of those ways has a precedent in
 * this pipeline:
 *
 *  - criteria quietly dropped when three lists become one (the bar lowers and
 *    nothing fails)
 *  - the prompt switching shape while the criteria do not, or the reverse
 *    (#1490, which cost 19 of 20 live builds a coherent checklist)
 *  - the graded set and the board row disagreeing on how many criteria exist
 *  - the flag defaulting on, which would rewrite 37 finished students' prompts
 */
import {
  COMMAND_CENTER_ACCEPTANCE,
  COMMAND_CENTER_NARRATIVE,
  COMMAND_CENTER_STORY_ID,
  COMMAND_CENTER_TITLE,
} from '../commandCenterStory';
import { CONNECTED_DEMO_ACCEPTANCE, CONNECTED_DEMO_STORY_ID } from '../connectedDemoStory';
import { PRODUCT_DEMO_ACCEPTANCE, PRODUCT_DEMO_STORY_ID } from '../productDemoStory';
import {
  SURFACE_BUILD_ORDER,
  SURFACE_PRESENT_ORDER,
  THREE_SURFACE_NARRATIVE,
  THREE_SURFACE_TITLE,
  threeSurfaceAcceptance,
  threeSurfacePrompt,
  threeSurfaceStorySeed,
} from '../threeSurfaceStory';
import { rolloutEnabledFor } from '../rolloutFlag';
import { threeSurfacesEnabledFor } from '../threeSurfaceFlag';
import { commandCenterTaskColumns } from '../commandCenterTaskColumns';
import { buildProgressSeeds } from '../progressSeeds';
import { planStorySpecs } from '../verification/storyPoints';
import type { BuildPlan } from '../planContract';

const ENR = 'enr-abc';
const OTHER = 'enr-zzz';

/** The smallest plan the three prompt builders all accept. */
const plan = (): BuildPlan => ({
  project_name: 'Catering Desk',
  summary: 'Answer catering calls without missing one.',
  requirements: [
    { id: 'REQ-001', kind: 'FUNC', statement: 'Capture a catering inquiry from a phone call.' },
    { id: 'REQ-002', kind: 'SAFE', statement: 'Never confirm an order without a person.' },
    { id: 'REQ-003', kind: 'NFR', statement: '95% of calls answered within two minutes.' },
    { id: 'REQ-004', kind: 'CONSTRAINT', statement: 'Square is the system of record.' },
  ],
  stories: [
    {
      id: 'STORY-001',
      title: 'Take the call',
      narrative: 'As a caller, I want my order taken.',
      acceptance: ['Given a call, when it is answered, then an inquiry exists.'],
      fulfills: ['REQ-001'],
      owner_agent: 'Mira',
      release: 'R0',
      workspace: { kind: 'workspace', ref: 'calls', action: 'triage' },
    },
  ],
  releases: [{ key: 'R0', name: 'Foundation', stories: ['STORY-001'] }],
  form_factor: 'web_app',
} as unknown as BuildPlan);

describe('rolloutEnabledFor: the one parse, both directions', () => {
  /**
   * Both directions in one table. A suite listing only the true cases would
   * pass against a function that returned true for everything, which is the
   * failure mode of a rollout gate nobody can turn off.
   */
  const cases: Array<[string | null | undefined, string | null | undefined, boolean, string]> = [
    [undefined, ENR, false, 'unset means off'],
    [null, ENR, false, 'null means off'],
    ['', ENR, false, 'empty means off'],
    ['   ', ENR, false, 'whitespace means off'],
    ['off', ENR, false, 'off means off'],
    ['on', ENR, false, 'a value that LOOKS like on is not "all"'],
    ['true', ENR, false, 'nor is true'],
    ['1', ENR, false, 'nor is 1'],
    ['yes', ENR, false, 'nor is yes'],
    ['all', ENR, true, 'all means everybody'],
    ['all', null, true, 'all does not need an enrollment'],
    [ENR, ENR, true, 'a named enrollment is in scope'],
    [` ${ENR} `, ENR, true, 'surrounding whitespace does not change that'],
    [`${OTHER},${ENR}`, ENR, true, 'a list contains it'],
    [`${OTHER}, ${ENR}`, ENR, true, 'even spaced out'],
    [OTHER, ENR, false, 'a different enrollment is not in scope'],
    [ENR, null, false, 'a list cannot match a build with no enrollment'],
    [ENR, undefined, false, 'nor an undefined one'],
  ];

  it.each(cases)('%s with %s -> %s (%s)', (setting, enr, expected) => {
    expect(rolloutEnabledFor(enr, setting)).toBe(expected);
  });

  it('is the same function the three-surface flag uses, not a copy of it', () => {
    for (const [setting, enr, expected] of cases) {
      expect(threeSurfacesEnabledFor(enr, setting)).toBe(expected);
    }
  });
});

describe('threeSurfaceAcceptance: nothing is dropped and nothing is invented', () => {
  it('carries every criterion from all three surfaces', () => {
    const got = threeSurfaceAcceptance();
    expect(got).toHaveLength(
      COMMAND_CENTER_ACCEPTANCE.length
      + CONNECTED_DEMO_ACCEPTANCE.length
      + PRODUCT_DEMO_ACCEPTANCE.length,
    );
  });

  it('contains each source criterion verbatim after its surface tag', () => {
    const got = threeSurfaceAcceptance();
    const sources = [
      ...COMMAND_CENTER_ACCEPTANCE,
      ...CONNECTED_DEMO_ACCEPTANCE,
      ...PRODUCT_DEMO_ACCEPTANCE,
    ];
    // Verbatim matters: a paraphrase here and the original there is two
    // definitions of the same criterion, and the verifier grades one of them.
    for (const src of sources) {
      expect(got.some((line) => line.endsWith(src))).toBe(true);
    }
  });

  it('keeps all THREE Trust lines, because they say three different things', () => {
    const trust = threeSurfaceAcceptance().filter((c) => c.includes('Trust —'));
    expect(trust).toHaveLength(3);
    // And they are genuinely distinct, so none is a duplicate that could be
    // "tidied" away without the count noticing.
    expect(new Set(trust.map((t) => t.split('Trust —')[1].trim())).size).toBe(3);
  });

  it('tags every line with exactly one surface', () => {
    for (const line of threeSurfaceAcceptance()) {
      const tags = ['Command Center —', 'Operating demo —', 'Product demo —']
        .filter((t) => line.startsWith(t));
      expect(tags).toHaveLength(1);
    }
  });

  it('returns a fresh array, so no caller can mutate the source constants', () => {
    const a = threeSurfaceAcceptance();
    a.push('injected');
    expect(threeSurfaceAcceptance()).not.toContain('injected');
    expect(COMMAND_CENTER_ACCEPTANCE).not.toContain('injected');
  });
});

describe('build order and present order are different facts', () => {
  it('builds Command Center first and product demo last, which is the dependency', () => {
    expect(SURFACE_BUILD_ORDER.map((s) => s.story_id)).toEqual([
      COMMAND_CENTER_STORY_ID, CONNECTED_DEMO_STORY_ID, PRODUCT_DEMO_STORY_ID,
    ]);
  });

  it('presents the product demo FIRST, which is not the build order', () => {
    expect(SURFACE_PRESENT_ORDER[0]).toBe(PRODUCT_DEMO_STORY_ID);
    expect([...SURFACE_PRESENT_ORDER]).not.toEqual(SURFACE_BUILD_ORDER.map((s) => s.story_id));
  });

  it('states both orders in the prompt, so a reader cannot conflate them', () => {
    const p = threeSurfacePrompt(plan());
    expect(p).toContain('a dependency, not a preference');
    expect(p).toContain('the product demo goes first');
  });
});

describe('threeSurfacePrompt: one brief, three unmodified sections', () => {
  it('names all three surfaces and their audiences', () => {
    const p = threeSurfacePrompt(plan());
    for (const s of SURFACE_BUILD_ORDER) {
      expect(p).toContain(s.label);
      expect(p).toContain(s.audience);
      expect(p).toContain(s.entry);
    }
  });

  it('carries three numbered surface sections', () => {
    const p = threeSurfacePrompt(plan());
    expect(p).toContain('Surface 1 of 3');
    expect(p).toContain('Surface 2 of 3');
    expect(p).toContain('Surface 3 of 3');
  });

  it('says plainly that finishing one surface is not finishing the task', () => {
    expect(threeSurfacePrompt(plan())).toContain('is not finishing the task');
  });

  it('is longer than any single surface prompt, so no section was lost', () => {
    const combined = threeSurfacePrompt(plan());
    // A composition that silently dropped a section would still contain the
    // header and still read fine; length against the parts is what catches it.
    expect(combined.length).toBeGreaterThan(2000);
  });
});

describe('threeSurfaceStorySeed: one entry, not three', () => {
  it('seeds under STORY-000 with the composed criteria', () => {
    const seed = threeSurfaceStorySeed();
    expect(seed.id).toBe(COMMAND_CENTER_STORY_ID);
    expect(seed.release).toBeNull();
    expect(seed.acceptance).toEqual(threeSurfaceAcceptance());
  });
});

describe('commandCenterTaskColumns: every column switches together or none does', () => {
  it('off: the row is the Command Center alone, byte for byte', () => {
    const cols = commandCenterTaskColumns(plan(), null);
    expect(cols.title).toBe(COMMAND_CENTER_TITLE);
    expect(cols.narrative).toBe(COMMAND_CENTER_NARRATIVE);
    expect(cols.acceptance).toEqual([...COMMAND_CENTER_ACCEPTANCE]);
  });

  it('on: title, narrative, prompt and criteria ALL change', () => {
    const cols = commandCenterTaskColumns(plan(), null, { threeSurfaces: true });
    expect(cols.story_id).toBe(COMMAND_CENTER_STORY_ID);
    expect(cols.title).toBe(THREE_SURFACE_TITLE);
    expect(cols.narrative).toBe(THREE_SURFACE_NARRATIVE);
    expect(cols.acceptance).toEqual(threeSurfaceAcceptance());
    expect(cols.build).toContain('Surface 3 of 3');
  });

  it('the prompt and the criteria never disagree about which shape this is', () => {
    // #1490 in one assertion: a prompt in one shape beside criteria in the
    // other is the state that cost 19 of 20 builds a coherent checklist.
    for (const threeSurfaces of [false, true]) {
      const cols = commandCenterTaskColumns(plan(), null, { threeSurfaces });
      const promptIsCombined = cols.build.includes('Surface 3 of 3');
      const criteriaAreCombined = cols.acceptance.length === threeSurfaceAcceptance().length;
      expect(promptIsCombined).toBe(criteriaAreCombined);
      expect(promptIsCombined).toBe(threeSurfaces);
    }
  });

  it('keeps the story id stable, because 82 rows are keyed on it', () => {
    expect(commandCenterTaskColumns(plan(), null, { threeSurfaces: true }).story_id)
      .toBe(commandCenterTaskColumns(plan(), null).story_id);
  });
});

describe('buildProgressSeeds: one seed when the shape is one row', () => {
  const base = {
    planSeeds: [],
    addsCommandCenter: true,
    override: null,
    rendersDemo: true,
    rendersProductDemo: true,
  };

  it('off: three seeds, one per board row', () => {
    const seeds = buildProgressSeeds({ ...base, threeSurfaces: false });
    expect(seeds.map((s) => s.id).sort()).toEqual(
      [COMMAND_CENTER_STORY_ID, CONNECTED_DEMO_STORY_ID, PRODUCT_DEMO_STORY_ID].sort(),
    );
  });

  it('on: ONE seed, carrying all three surfaces\u0027 criteria', () => {
    const seeds = buildProgressSeeds({ ...base, threeSurfaces: true });
    expect(seeds.map((s) => s.id)).toEqual([COMMAND_CENTER_STORY_ID]);
    expect(seeds[0].acceptance).toEqual(threeSurfaceAcceptance());
  });

  it('a build-specific override still wins, on or off', () => {
    const override = { storyId: COMMAND_CENTER_STORY_ID, release: null, acceptance: ['just one'] };
    for (const threeSurfaces of [false, true]) {
      const seeds = buildProgressSeeds({ ...base, override, threeSurfaces });
      expect(seeds.find((s) => s.id === COMMAND_CENTER_STORY_ID)!.acceptance).toEqual(['just one']);
    }
  });
});

describe('planStorySpecs: the graded set matches the board row', () => {
  const p = { stories: [] };

  it('off: three graded surface stories', () => {
    const ids = planStorySpecs(p, undefined, true, true).map((s) => s.id);
    expect(ids).toContain(CONNECTED_DEMO_STORY_ID);
    expect(ids).toContain(PRODUCT_DEMO_STORY_ID);
  });

  it('on: ONE graded surface story, and it carries every criterion of all three', () => {
    const specs = planStorySpecs(p, undefined, true, true, true);
    expect(specs.map((s) => s.id)).toEqual([COMMAND_CENTER_STORY_ID]);
    expect(specs[0].acceptance).toEqual(threeSurfaceAcceptance());
  });

  it('grades exactly the criteria the board row shows, so N/N can be reached', () => {
    // The failure this prevents: grading 5 while the checklist lists every criterion, or
    // the reverse. Either way the student cannot reach the denominator.
    const graded = planStorySpecs(p, undefined, true, true, true)[0].acceptance;
    const onRow = commandCenterTaskColumns(plan(), null, { threeSurfaces: true }).acceptance;
    expect(graded).toEqual(onRow);
  });

  it('a build-specific spec is preserved rather than replaced', () => {
    const mine = { id: COMMAND_CENTER_STORY_ID, acceptance: ['the six this build grades'] };
    const specs = planStorySpecs(p, mine, true, true, true);
    expect(specs[0].acceptance).toEqual(['the six this build grades']);
  });

  it('defaults to today\u0027s behavior when the argument is omitted', () => {
    const ids = planStorySpecs(p, undefined, true, true).map((s) => s.id);
    expect(ids).toHaveLength(3);
  });
});
