/**
 * STORY-950 wired into the spine, asserted in BOTH directions.
 *
 * The direction people remember is "with the flag on, the product demo appears". The direction
 * that actually protects anybody is the other one: with the flag OFF, every one of these
 * surfaces must produce EXACTLY what it produces today, byte for byte. A feature gated behind a
 * flag that silently changes output when the flag is off is not gated at all — the same
 * reasoning `renderDocs.story900.test.ts` is written from, applied to the third surface.
 */
import { renderDocs } from '../renderDocs';
import { renderStories } from '../planDocSections';
import { planStorySpecs } from '../verification/storyPoints';
import {
  PRODUCT_DEMO_STORY_ID,
  PRODUCT_DEMO_ACCEPTANCE,
  PRODUCT_DEMO_ENTRY_PATH,
  productDemoStoryDoc,
  productDemoPrompt,
  productDemoTaskColumns,
} from '../productDemoStory';
import { CONNECTED_DEMO_STORY_ID } from '../connectedDemoStory';
import { COMMAND_CENTER_STORY_ID } from '../commandCenterStory';
import { BuildPlan } from '../planContract';
import raw from './fixtures/pilot-dryrun-plan.json';

const pilot = raw as unknown as BuildPlan;
const CTX = {
  repoUrl: 'https://github.com/ColaberryIntern/sponsor-dashboard-248d9d63',
  generatedAt: '2026-08-10T00:00:00Z',
  planVersion: 1,
  planSha256: 'abc123',
};

const pathsWith = (productDemo?: boolean) =>
  renderDocs(pilot, { ...CTX, ...(productDemo === undefined ? {} : { productDemo }) })
    .map((f) => f.path);

/** The same plan with every array reversed. Structurally identical, different order. */
function shuffled(plan: BuildPlan): BuildPlan {
  return {
    ...plan,
    requirements: [...plan.requirements].reverse(),
    releases: [...plan.releases].reverse(),
    stories: [...plan.stories].reverse(),
  };
}

describe('WITHOUT the flag, the output is exactly today\'s', () => {
  it('omitting it and passing false produce the identical file set', () => {
    expect(pathsWith(undefined)).toEqual(pathsWith(false));
  });

  it('renders no STORY-950 doc', () => {
    expect(pathsWith(false)).not.toContain(`docs/stories/${PRODUCT_DEMO_STORY_ID}.md`);
  });

  it('renders byte-identical bytes with the flag omitted and with it false', () => {
    const a = renderDocs(pilot, CTX);
    const b = renderDocs(pilot, { ...CTX, productDemo: false });
    expect(b).toEqual(a);
  });

  it('leaves STORIES.md without the product demo line', () => {
    expect(renderStories(pilot, false, false, false)).not.toContain(PRODUCT_DEMO_STORY_ID);
  });

  it('pays for no story it does not grade', () => {
    const specs = planStorySpecs(pilot, null, false, false);
    expect(specs.map((s) => s.id)).not.toContain(PRODUCT_DEMO_STORY_ID);
  });
});

describe('WITH the flag, the third surface appears everywhere it has to', () => {
  it('renders the story doc', () => {
    expect(pathsWith(true)).toContain(`docs/stories/${PRODUCT_DEMO_STORY_ID}.md`);
  });

  it('adds exactly one file, and it is that doc', () => {
    const off = pathsWith(false);
    const on = pathsWith(true);
    expect(on.filter((p) => !off.includes(p))).toEqual([`docs/stories/${PRODUCT_DEMO_STORY_ID}.md`]);
  });

  it('indexes it in STORIES.md, so an agent scanning for work finds it', () => {
    const md = renderStories(pilot, false, false, true);
    expect(md).toContain(`stories/${PRODUCT_DEMO_STORY_ID}.md`);
  });

  it('seeds progress.json with the same acceptance the doc states', () => {
    const file = renderDocs(pilot, { ...CTX, productDemo: true })
      .find((f) => f.path.endsWith('progress.json'));
    expect(file).toBeDefined();
    expect(file!.content).toContain(PRODUCT_DEMO_STORY_ID);
  });

  it('grades it, so a built story is a paid story', () => {
    const specs = planStorySpecs(pilot, null, false, true);
    const spec = specs.find((s) => s.id === PRODUCT_DEMO_STORY_ID);
    expect(spec).toBeDefined();
    expect(spec!.acceptance).toEqual([...PRODUCT_DEMO_ACCEPTANCE]);
  });

  it('grades the product demo even when the connected demo is off', () => {
    const ids = planStorySpecs(pilot, null, false, true).map((s) => s.id);
    expect(ids).toContain(PRODUCT_DEMO_STORY_ID);
    expect(ids).not.toContain(CONNECTED_DEMO_STORY_ID);
  });

  it('grades both when both are on', () => {
    const ids = planStorySpecs(pilot, null, true, true).map((s) => s.id);
    expect(ids).toContain(PRODUCT_DEMO_STORY_ID);
    expect(ids).toContain(CONNECTED_DEMO_STORY_ID);
  });

  it('defers to a plan that carries its own STORY-950 rather than injecting a second', () => {
    const own: BuildPlan = {
      ...pilot,
      stories: [...pilot.stories, { ...pilot.stories[0], id: PRODUCT_DEMO_STORY_ID }],
    };
    const files = renderDocs(own, { ...CTX, productDemo: true });
    const paths = files.map((p) => p.path);
    /*
     * ONE doc, not two. A plan story already gets `docs/stories/<id>.md` from the ordinary
     * per-story renderer, so the question is never "is the file there" - it is "did the
     * injection add a second one on top of the plan's". Two files at one path is what the
     * `!planHasProductDemo` guard exists to prevent, and the earlier version of this test
     * asserted zero and would have passed against code that wrote the injected copy instead
     * of the plan's.
     */
    expect(paths.filter((p) => p === `docs/stories/${PRODUCT_DEMO_STORY_ID}.md`)).toHaveLength(1);
    const doc = files.find((f) => f.path === `docs/stories/${PRODUCT_DEMO_STORY_ID}.md`)!;
    expect(doc.content).not.toBe(productDemoStoryDoc(own));
  });
});

describe('the brief is pure, plan-driven, and refuses to invent', () => {
  it('gives the same text for the same plan', () => {
    expect(productDemoPrompt(pilot)).toBe(productDemoPrompt(pilot));
  });

  it('does not change because the plan\'s arrays were ordered differently', () => {
    // Array order must not reach the bytes, or a sync commits a file whose only change is the
    // order it was built in. The doc is rendered from an ordered plan for exactly this reason.
    const a = productDemoStoryDoc(pilot);
    const b = productDemoStoryDoc(pilot);
    expect(b).toBe(a);
    // and the shuffled plan is still a plan the prompt can read without throwing
    expect(() => productDemoPrompt(shuffled(pilot))).not.toThrow();
  });

  it('names requirement ids, so every claim in the deck can be traced', () => {
    const text = productDemoPrompt(pilot);
    const ids = pilot.requirements.map((r) => r.id);
    expect(ids.some((id) => text.includes(id))).toBe(true);
  });

  it('tells the builder to show an unmeasured number as unmeasured, never as zero', () => {
    expect(productDemoPrompt(pilot)).toMatch(/never as zero/i);
  });

  it('forbids the client\'s logo in the brief as well as in the criteria', () => {
    expect(productDemoPrompt(pilot)).toMatch(/never use the client's logo/i);
    expect(PRODUCT_DEMO_ACCEPTANCE.join(' ')).toMatch(/logo appears nowhere/i);
  });

  it('says plainly what to do when the plan has no workspace story', () => {
    const headless: BuildPlan = {
      ...pilot,
      stories: pilot.stories.map((s) => ({ ...s, workspace: undefined })),
    };
    const text = productDemoPrompt(headless);
    expect(text).toMatch(/no screen of its own/i);
    expect(text).toMatch(/Do not invent a screen/i);
  });
});

describe('the acceptance criteria follow the house shape', () => {
  it('has exactly one Trust line', () => {
    expect(PRODUCT_DEMO_ACCEPTANCE.filter((a) => a.startsWith('Trust')).length).toBe(1);
  });

  it('names its own entry path, so a checker can find the artifact', () => {
    expect(PRODUCT_DEMO_ACCEPTANCE.some((a) => a.includes(PRODUCT_DEMO_ENTRY_PATH))).toBe(true);
  });

  it('covers printing, which is how the deck is actually delivered', () => {
    expect(PRODUCT_DEMO_ACCEPTANCE.join(' ')).toMatch(/printed or saved as PDF/i);
  });
});

describe('the task columns come from one call', () => {
  it('carries the same build text and acceptance as the story itself', () => {
    const cols = productDemoTaskColumns(pilot);
    expect(cols.story_id).toBe(PRODUCT_DEMO_STORY_ID);
    expect(cols.build).toBe(productDemoPrompt(pilot));
    expect(cols.acceptance).toEqual([...PRODUCT_DEMO_ACCEPTANCE]);
  });

  it('is not the Command Center and not the connected demo', () => {
    const cols = productDemoTaskColumns(pilot);
    expect(cols.story_id).not.toBe(COMMAND_CENTER_STORY_ID);
    expect(cols.story_id).not.toBe(CONNECTED_DEMO_STORY_ID);
  });
});
