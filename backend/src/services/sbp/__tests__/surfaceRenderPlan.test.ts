/**
 * WHICH files each shape puts in a student's repo, asserted in both directions.
 *
 * ── WHY THIS IS A TEST FILE AND NOT A PARAGRAPH ─────────────────────────────
 *
 * The gating was six booleans inline in `renderDocs`, each read by two or three
 * places further down a 500-line function. One of them — the choice of STORY-000
 * document renderer under the three-surface shape — was never written, and
 * nothing failed, because there was no single expression anybody could read to
 * see that the board row and the repo document described different work.
 *
 * So the gate matrix is now a decision you can print, and this file prints it.
 *
 * ── THE TWO DIRECTIONS ──────────────────────────────────────────────────────
 *
 * With the shape ON, STORY-000 must cover three surfaces and the two surfaces
 * folded into it must not get their own briefs.
 *
 * With the shape OFF, the output must be byte-identical to today's, for every
 * combination of the other flags. 82 projects already hold these files and
 * `repoWriter` skips a write only on a content-hash match, so one changed
 * character commits a no-op rewrite to all of them.
 *
 * ── THE DISTINCTION MOST LIKELY TO BE BROKEN LATER ──────────────────────────
 *
 * A story DOC and the demo ENGINE gate differently, in opposite directions:
 * the STORY-900 doc must disappear on the composed shape, and the four
 * `docs/demo-kit/` files must not. Surface 2 of the three IS the operating demo,
 * so suppressing the kit alongside the doc briefs a student to build a demo and
 * hands them no engine to build it with. That is asserted explicitly below
 * rather than left to be inferred from a path list.
 */
import { surfaceRenderPlan } from '../surfaceRenderPlan';
import { renderDocs } from '../renderDocs';
import { renderStories } from '../planDocSections';
import { commandCenterStoryDoc, threeSurfaceStoryDoc } from '../story000Document';
import { threeSurfaceAcceptance } from '../threeSurfaceStory';
import { COMMAND_CENTER_STORY_ID } from '../commandCenterStory';
import { CONNECTED_DEMO_STORY_ID } from '../connectedDemoStory';
import { PRODUCT_DEMO_STORY_ID } from '../productDemoStory';
import { BuildPlan } from '../planContract';
import raw from './fixtures/pilot-dryrun-plan.json';

const pilot = raw as unknown as BuildPlan;
const CTX = {
  repoUrl: 'https://github.com/ColaberryIntern/sponsor-dashboard-248d9d63',
  generatedAt: '2026-08-10T00:00:00Z',
  planVersion: 1,
  planSha256: 'abc123',
};

const CC_DOC = `docs/stories/${COMMAND_CENTER_STORY_ID}.md`;
const DEMO_DOC = `docs/stories/${CONNECTED_DEMO_STORY_ID}.md`;
const PD_DOC = `docs/stories/${PRODUCT_DEMO_STORY_ID}.md`;

const render = (extra: Record<string, unknown> = {}) => renderDocs(pilot, { ...CTX, ...extra });
const paths = (extra: Record<string, unknown> = {}) => render(extra).map((f) => f.path);
const body = (extra: Record<string, unknown>, path: string) =>
  render(extra).find((f) => f.path === path)?.content ?? '';

describe('the decision picks the renderer by shape', () => {
  it('chooses the composed document when the shape is on', () => {
    expect(surfaceRenderPlan(pilot, { threeSurfaces: true }).storyDoc).toBe(threeSurfaceStoryDoc);
  });

  it('chooses the one-surface document otherwise, including when the field is absent', () => {
    for (const ctx of [{}, { threeSurfaces: false }]) {
      expect(surfaceRenderPlan(pilot, ctx).storyDoc).toBe(commandCenterStoryDoc);
    }
  });

  it('treats only a literal true as on, so a truthy string cannot switch 82 repos', () => {
    const ctx = { threeSurfaces: 'yes' } as unknown as { threeSurfaces?: boolean };
    expect(surfaceRenderPlan(pilot, ctx).storyDoc).toBe(commandCenterStoryDoc);
    expect(surfaceRenderPlan(pilot, ctx).threeSurfaces).toBe(false);
  });
});

describe('the doc and the engine gate differently', () => {
  const on = surfaceRenderPlan(pilot, { threeSurfaces: true, connectedDemo: true, productDemo: true });

  it('suppresses the two folded-in briefs', () => {
    expect(on.rendersDemoDoc).toBe(false);
    expect(on.rendersProductDemoDoc).toBe(false);
  });

  it('still ships the demo engine, because surface 2 needs it', () => {
    expect(on.rendersDemoKit).toBe(true);
  });

  it('ships the engine even when the separate STORY-900 flag is off', () => {
    // Surface 2 of the composed shape IS the operating demo. A caller that sets
    // the shape and not the old per-surface flag must not leave the student
    // without the engine.
    expect(surfaceRenderPlan(pilot, { threeSurfaces: true }).rendersDemoKit).toBe(true);
  });

  it('keeps the old behaviour with the shape off', () => {
    const off = surfaceRenderPlan(pilot, { connectedDemo: true, productDemo: true });
    expect(off.rendersDemoDoc).toBe(true);
    expect(off.rendersDemoKit).toBe(true);
    expect(off.rendersProductDemoDoc).toBe(true);
  });

  it('lets the PLAN win wherever it carries one of these stories itself', () => {
    const withDemo = {
      ...pilot,
      stories: [...pilot.stories, { ...pilot.stories[0], id: CONNECTED_DEMO_STORY_ID }],
    } as BuildPlan;
    const p = surfaceRenderPlan(withDemo, { threeSurfaces: true, connectedDemo: true });
    expect(p.rendersDemo).toBe(false);
    expect(p.rendersDemoKit).toBe(false);
  });
});

describe('renderDocs, shape ON', () => {
  const ON = { threeSurfaces: true, connectedDemo: true, productDemo: true };

  it('writes STORY-000 and not the two folded-in briefs', () => {
    const p = paths(ON);
    expect(p).toContain(CC_DOC);
    expect(p).not.toContain(DEMO_DOC);
    expect(p).not.toContain(PD_DOC);
  });

  it('still writes the demo kit', () => {
    expect(paths(ON).filter((x) => x.startsWith('docs/demo-kit/')).length).toBeGreaterThan(0);
  });

  it('puts all 19 criteria in the document the student actually reads', () => {
    // THE defect. Before this, the board row carried 19 and this file carried 5.
    const doc = body(ON, CC_DOC);
    for (const c of threeSurfaceAcceptance()) expect(doc).toContain(`- [ ] ${c}`);
  });

  it('writes the composed document, not the one-surface one', () => {
    expect(body(ON, CC_DOC)).not.toBe(commandCenterStoryDoc(pilot, null, { writeAccess: null }));
    expect(body(ON, CC_DOC)).toContain('## The three surfaces this one story builds');
  });

  it('indexes one story in STORIES.md, naming all three surfaces', () => {
    const idx = body(ON, 'docs/STORIES.md');
    expect(idx).toContain('Build your Command Center and both demos');
    expect(idx).not.toContain(`stories/${CONNECTED_DEMO_STORY_ID}.md`);
    expect(idx).not.toContain(`stories/${PRODUCT_DEMO_STORY_ID}.md`);
  });

  it('never links a brief it did not write', () => {
    // The failure this guards is a link in STORIES.md with no file behind it,
    // which is how an agent scanning the index ends up reading nothing.
    const written = new Set(paths(ON));
    const idx = body(ON, 'docs/STORIES.md');
    for (const m of idx.matchAll(/\(stories\/([A-Za-z0-9.\-_]+\.md)\)/g)) {
      expect(written.has(`docs/stories/${m[1]}`)).toBe(true);
    }
  });

  it('lets a build-specific override win, because its criteria are what that build is graded on', () => {
    const over = {
      ...ON,
      commandCenterOverride: {
        storyId: 'sponsor.STORY-000',
        release: null,
        acceptance: ['Given their own rung, when it is claimed, then it is graded on their own list.'],
        doc: '# their own brief\n',
      },
    };
    expect(body(over, 'docs/stories/sponsor.STORY-000.md')).toBe('# their own brief\n');
    // And the composed criteria do NOT reach a build graded on its own list.
    expect(body(over, 'docs/stories/sponsor.STORY-000.md')).not.toContain('Operating demo —');
  });
});

describe('renderDocs, shape OFF - the bytes must not move', () => {
  it.each([
    ['no flags', {}],
    ['connected demo', { connectedDemo: true }],
    ['product demo', { productDemo: true }],
    ['both demos', { connectedDemo: true, productDemo: true }],
  ])('%s: absent and explicitly false render identically', (_label, flags) => {
    expect(render(flags)).toEqual(render({ ...flags, threeSurfaces: false }));
  });

  it('writes the one-surface STORY-000 document', () => {
    expect(body({}, CC_DOC)).toBe(commandCenterStoryDoc(pilot, null, { writeAccess: null }));
  });

  it('still writes both separate briefs when their own flags are on', () => {
    const p = paths({ connectedDemo: true, productDemo: true });
    expect(p).toContain(DEMO_DOC);
    expect(p).toContain(PD_DOC);
  });

  it('leaves STORIES.md exactly as it reads today', () => {
    expect(renderStories(pilot, true, false, true))
      .toBe(renderStories(pilot, true, false, true, false));
    const idx = renderStories(pilot, true, false, true);
    expect(idx).toContain('— Build your Command Center\n');
    expect(idx).not.toContain('and both demos');
  });
});
