/**
 * The STORY-000 document must describe the story the student is GRADED on.
 *
 * ── THE DEFECT THESE PIN (RND-37) ───────────────────────────────────────────
 *
 * The three-surface shape shipped on 11 December 2026 with the document left
 * behind. `renderDocs` accepted `ctx.threeSurfaces` and passed it to
 * `progressSeeds` and nothing else, so with the shape on:
 *
 *   - the board row carried a 64,466-character brief covering all three
 *     surfaces and all 19 criteria, and
 *   - `docs/stories/STORY-000.md` came out byte-identical to the one-surface
 *     version: 50,177 characters about one of the three.
 *
 * A student read "build your Command Center" and was graded on three. Two
 * renderings of one story derived from different sources, one updated and one
 * not — the #1490 class, non-convergent, so re-running never repaired it.
 *
 * ── WHAT IS ASSERTED, AND IN BOTH DIRECTIONS ────────────────────────────────
 *
 * The direction people remember is "with the shape on, the document covers three
 * surfaces". The direction that protects the 82 students who already have this
 * file committed is the other one: with the shape OFF the bytes must not move at
 * all, because `repoWriter` skips a write only on a content-hash match and a
 * single changed character commits a no-op rewrite to every one of those repos.
 *
 * The seed block gets the same treatment `commandCenterStory.writeAccess.test.ts`
 * gives the one-surface block: it is pushed through `parseProgressFile` and
 * `decideStory` and must come back with nothing unrecognised. A copyable block
 * that does not match the graded wording is the drift it exists to prevent.
 */
import {
  commandCenterStoryDoc,
  threeSurfaceStoryDoc,
} from '../story000Document';
import {
  COMMAND_CENTER_ACCEPTANCE,
  COMMAND_CENTER_STORY_ID,
  commandCenterPrompt,
} from '../commandCenterStory';
import {
  CONNECTED_DEMO_ACCEPTANCE,
  CONNECTED_DEMO_ENTRY_PATH,
} from '../connectedDemoStory';
import {
  PRODUCT_DEMO_ACCEPTANCE,
  PRODUCT_DEMO_ENTRY_PATH,
} from '../productDemoStory';
import {
  SURFACE_BUILD_ORDER,
  threeSurfaceAcceptance,
  threeSurfacePrompt,
  threeSurfaceProgressSeedBlock,
  threeSurfaceStorySeed,
} from '../threeSurfaceStory';
import { parseProgressFile } from '../verification/progressContract';
import { decideStory } from '../verification/verifyDecision';
import { BuildPlan } from '../planContract';
import raw from './fixtures/pilot-dryrun-plan.json';

const pilot = raw as unknown as BuildPlan;

const one = (writeAccess?: 'push' | 'pull_only' | null) =>
  commandCenterStoryDoc(pilot, null, { writeAccess });
const three = (writeAccess?: 'push' | 'pull_only' | null) =>
  threeSurfaceStoryDoc(pilot, null, { writeAccess });

describe('the three-surface document describes three surfaces', () => {
  it('carries every one of the 19 criteria, verbatim', () => {
    const doc = three('push');
    const criteria = threeSurfaceAcceptance();
    expect(criteria).toHaveLength(
      COMMAND_CENTER_ACCEPTANCE.length
      + CONNECTED_DEMO_ACCEPTANCE.length
      + PRODUCT_DEMO_ACCEPTANCE.length,
    );
    for (const c of criteria) {
      expect(doc).toContain(`- [ ] ${c}`);
    }
  });

  it('states the real criterion count in the repair warning, not the old five', () => {
    expect(three('push')).toContain(`there are ${threeSurfaceAcceptance().length} now.`);
    expect(one('push')).toContain(`there are ${COMMAND_CENTER_ACCEPTANCE.length} now.`);
  });

  it('names all three entry paths, so a student who reads only the top knows there are three files', () => {
    const head = three('push').split('## If you are Claude Code opening this file cold')[0];
    expect(head).toContain('command-center/index.html');
    expect(head).toContain(CONNECTED_DEMO_ENTRY_PATH);
    expect(head).toContain(PRODUCT_DEMO_ENTRY_PATH);
  });

  it('carries the COMPOSED brief, not the Command Center brief', () => {
    const doc = three('push');
    expect(doc).toContain(threeSurfacePrompt(pilot, null));
    // The composed brief contains the Command Center one, so the useful
    // assertion is the reverse: the one-surface doc does NOT carry the composed
    // brief, which is exactly what was wrong before.
    expect(one('push')).not.toContain(threeSurfacePrompt(pilot, null));
    expect(one('push')).toContain(commandCenterPrompt(pilot, null));
  });

  it('states the build order as a dependency and the presentation order separately', () => {
    const doc = three('push');
    expect(doc).toMatch(/the order is a dependency, not a preference/);
    expect(doc).toMatch(/the product demo goes first/);
    SURFACE_BUILD_ORDER.forEach((s, i) => {
      expect(doc).toContain(`${i + 1}. ${s.label} — ${s.why_here}.`);
    });
  });

  it('says finishing one surface is not finishing the story', () => {
    expect(three('push')).toMatch(/Finishing one of them is not finishing this story/);
  });

  it('is a genuinely different document from the one-surface one', () => {
    expect(three('push')).not.toBe(one('push'));
    expect(three('push').length).toBeGreaterThan(one('push').length);
  });

  it('does not claim the surfaces fulfil a requirement of the student\'s system', () => {
    // All three are windows ONTO the system, so none has a TRACEABILITY row. A
    // document that implied otherwise would send an agent looking for a
    // requirement id that does not exist.
    expect(three('push')).toContain('None of yours, and that is deliberate.');
    expect(three('push')).toMatch(/have no row in `docs\/TRACEABILITY\.md`/);
  });
});

describe('the pasteable seed block is the graded wording, not a paraphrase', () => {
  it('parses, and produces ZERO unrecognised criteria against the real 19-criterion spec', () => {
    const parsed = parseProgressFile(threeSurfaceProgressSeedBlock());
    if (!parsed.ok) throw new Error(`block did not parse: ${parsed.reason}`);

    const seed = threeSurfaceStorySeed();
    const verdict = decideStory({ id: seed.id, acceptance: seed.acceptance }, parsed.file, []);

    expect(verdict.unrecognised_criteria).toEqual([]);
    expect(verdict.rejected_claims).toEqual([]);
    expect(verdict.criteria_total).toBe(threeSurfaceAcceptance().length);
    // Nothing ticked, so nothing passes - which is the correct starting state.
    expect(verdict.criteria_passed).toBe(0);
  });

  it('a student who flips every flag on the copied block verifies all 19', () => {
    // Proves the block is a working starting point rather than a dead end: the
    // only thing standing between the pasted file and a full verdict is the work.
    const ticked = JSON.parse(threeSurfaceProgressSeedBlock());
    for (const c of ticked.stories[0].criteria) c.passed = true;

    const parsed = parseProgressFile(JSON.stringify(ticked));
    if (!parsed.ok) throw new Error(`ticked block did not parse: ${parsed.reason}`);

    const seed = threeSurfaceStorySeed();
    const verdict = decideStory({ id: seed.id, acceptance: seed.acceptance }, parsed.file, []);
    expect(verdict.criteria_passed).toBe(threeSurfaceAcceptance().length);
    expect(verdict.unrecognised_criteria).toEqual([]);
  });

  it('starts every one of the 19 at false - a pre-ticked copyable block is an instruction', () => {
    const block = JSON.parse(threeSurfaceProgressSeedBlock());
    expect(block.stories).toHaveLength(1);
    expect(block.stories[0].id).toBe(COMMAND_CENTER_STORY_ID);
    expect(block.stories[0].criteria).toHaveLength(threeSurfaceAcceptance().length);
    expect(block.stories[0].criteria.every((c: { passed: boolean }) => c.passed === false)).toBe(true);
  });

  it('is generated from the constant, so it cannot drift from what the verifier matches', () => {
    const block = threeSurfaceProgressSeedBlock();
    for (const c of threeSurfaceAcceptance()) {
      expect(block).toContain(JSON.stringify(c));
    }
  });

  it('appears in the document whenever the platform has not confirmed it can seed', () => {
    for (const access of ['pull_only', null, undefined] as const) {
      expect(three(access)).toContain(threeSurfaceProgressSeedBlock());
    }
  });
});

describe('the truth rules carry over to the composed shape', () => {
  it('claims "already seeded" only on a confirmed push', () => {
    expect(three('push')).toContain('already seeded');
    for (const access of ['pull_only', null, undefined] as const) {
      expect(three(access)).not.toContain('already seeded');
    }
  });

  it('distinguishes "we cannot write" from "we never checked"', () => {
    expect(three('pull_only')).toMatch(/cannot write to this repo/i);
    expect(three(null)).toMatch(/has not\n?\s*confirmed it can write/i);
  });

  it('never tells a student to overwrite a progress file holding their other stories', () => {
    for (const access of ['push', 'pull_only', null, undefined] as const) {
      expect(three(access)).not.toMatch(/replace .*progress\.json/i);
    }
    expect(three(null)).toContain('**Do not overwrite a');
  });

  it('is pure: same inputs, identical bytes', () => {
    expect(threeSurfaceStoryDoc(pilot, null, { writeAccess: 'push' }))
      .toBe(threeSurfaceStoryDoc(pilot, null, { writeAccess: 'push' }));
  });

  it('renders the truth section when given one and nothing when not', () => {
    const items = [{
      dimension: 'problem',
      value: 'Catering calls go unanswered through the lunch rush.',
      classification: 'FACT',
      provenance: 'client_confirmed',
      source_quote: 'we miss calls at lunch',
    }] as never;
    const withTruth = threeSurfaceStoryDoc(pilot, null, { writeAccess: 'push', truth: { items, revision: 2 } });
    expect(withTruth).toContain('## What the platform understands about this project');
    expect(three('push')).not.toContain('## What the platform understands about this project');
  });
});

describe('ONE renderer, so the two shapes cannot drift apart', () => {
  // The whole reason `renderStory000Doc` is parameterised rather than copied.
  // Every one of these sections is structure, and structure is shared: if a
  // future change adds one to a single shape, this fails and asks why.
  const SHARED = [
    '**Release:** ahead of the plan — this is day one, before your own stories',
    '**Owner:** you, with Claude Code',
    '## The requirement this satisfies',
    '## If you are Claude Code opening this file cold',
    '## Acceptance — your stop condition',
    'These are the exact lines the platform checks, character for character.',
    'When every box above is ticked **and** a commit names the story, the platform',
  ];

  it.each(SHARED)('both documents carry: %s', (line) => {
    expect(one('push')).toContain(line);
    expect(three('push')).toContain(line);
  });

  it('both file the story under the same id, because it is the same board row', () => {
    expect(one('push')).toContain(`# ${COMMAND_CENTER_STORY_ID} —`);
    expect(three('push')).toContain(`# ${COMMAND_CENTER_STORY_ID} —`);
  });

  it('only the three-surface document carries the surface index', () => {
    expect(three('push')).toContain('## The three surfaces this one story builds');
    expect(one('push')).not.toContain('## The three surfaces this one story builds');
  });
});
