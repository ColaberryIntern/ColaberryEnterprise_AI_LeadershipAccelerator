/**
 * The design reaches the page, and a spec without one is untouched.
 *
 * The second half is the part worth building carefully. Before this change there was no snapshot,
 * no golden file and nothing anywhere that compared the engine's output against a baseline, so
 * "renders exactly as it did" was not a claim anything could check. It is checked here by
 * RECONSTRUCTING the pre-change engine out of the shipped one, which works because the only text
 * this change adds to the stylesheet is the slot, and the slot is removed when there is no design.
 */
import { renderConnectedDemo, DEMO_DESIGN_SLOT } from '../demoRender';
import { demoKitFiles } from '../demoKit';
import { FONT_STACKS } from '../demoShape/designTokens';

const ENGINE = demoKitFiles().find((f) => f.path.endsWith('index.html'))!.content;

/** The engine as it was before the design layer: this change adds the slot and nothing else. */
const ENGINE_BEFORE = ENGINE.replace(DEMO_DESIGN_SLOT, '');

const spec = (app: Record<string, unknown> = {}) => ({
  schema_version: 2 as const,
  environment: 'demo' as const,
  app: {
    name: 'Coverage',
    descriptor: 'Fills open shifts.',
    persona: { name: 'Dana', role: 'Operator' },
    ...app,
  },
  events: [],
  screens: {},
  entities: {},
  nav: [],
});

describe('the slot is really in the engine, and in the right place', () => {
  it('ships exactly once', () => {
    expect(ENGINE.split(DEMO_DESIGN_SLOT)).toHaveLength(2);
  });

  it('sits after both light :root blocks and BEFORE the dark one', () => {
    /*
     * The position is the whole mechanism. After the light blocks, a stated token beats the
     * engine's default. Before the dark block, dark mode keeps its own coherent theme instead of
     * being handed a light surface by a spec that only thought about one mode. If a later edit
     * moves the slot past the dark block, a business that states a surface colour silently breaks
     * dark mode for every reader, and nothing else in the suite would notice.
     */
    const slotAt = ENGINE.indexOf(DEMO_DESIGN_SLOT);
    const chartRootAt = ENGINE.indexOf('--chart-muted: var(--muted);');
    const darkAt = ENGINE.indexOf('@media (prefers-color-scheme: dark)');
    expect(chartRootAt).toBeGreaterThan(-1);
    expect(darkAt).toBeGreaterThan(-1);
    expect(slotAt).toBeGreaterThan(chartRootAt);
    expect(slotAt).toBeLessThan(darkAt);
  });

  it('is inside the stylesheet, not loose in the document', () => {
    const styleEnd = ENGINE.indexOf('</style>');
    expect(ENGINE.indexOf(DEMO_DESIGN_SLOT)).toBeLessThan(styleEnd);
  });
});

describe('a spec that states no design renders the bytes that shipped before', () => {
  it('is byte identical to the pre-change engine, not merely similar', () => {
    expect(renderConnectedDemo(spec(), ENGINE)).toBe(renderConnectedDemo(spec(), ENGINE_BEFORE));
  });

  it('leaves behind no comment, no empty :root and no blank line', () => {
    const html = renderConnectedDemo(spec(), ENGINE);
    expect(html).not.toContain('__DEMO_DESIGN__');
    expect(html).not.toContain("The business's own design");
    expect(html).not.toContain(':root {\n}');
  });

  it('holds for a spec that states an operating model and an attention model too', () => {
    // The three optional blocks are independent; adding the other two must not pull in a design.
    const rich = spec({
      operating_model: { kind: 'dispatch', why: 'Shifts move.', evidence: [{ entity: 'shift' }] },
      attention_model: { kind: 'wallboard', why: 'Read on the wall.', evidence: ['no_approvals'] },
    });
    expect(renderConnectedDemo(rich, ENGINE)).toBe(renderConnectedDemo(rich, ENGINE_BEFORE));
  });
});

describe('a spec that states a design gets one', () => {
  it('writes a :root block with the stated tokens', () => {
    const html = renderConnectedDemo(spec({ design: { accent: '#C20E1E', ink: '#12211F' } }), ENGINE);
    expect(html).toContain(':root {\n  --accent: #C20E1E;\n  --ink: #12211F;\n}');
  });

  it('resolves a typeface NAME to this repo\'s stack, never the spec\'s own text', () => {
    const html = renderConnectedDemo(spec({ design: { body: 'corbel' } }), ENGINE);
    expect(html).toContain(`--body: ${FONT_STACKS.corbel};`);
    expect(html).not.toContain('--body: corbel;');
  });

  it('treats app.accent as shorthand, so the field the scaffold has always written works', () => {
    /*
     * `app.accent` was written by the scaffold, instructed by the platform build prompt and read by
     * the engine's boot for months, while the closed contract stripped it before it was persisted.
     * Now that it is declared, it must actually reach the stylesheet.
     */
    const html = renderConnectedDemo(spec({ accent: '#C20E1E' }), ENGINE);
    expect(html).toContain('--accent: #C20E1E;');
  });

  it('lets an explicit design.accent win over the shorthand', () => {
    const html = renderConnectedDemo(spec({ accent: '#111111', design: { accent: '#C20E1E' } }), ENGINE);
    expect(html).toContain('--accent: #C20E1E;');
    expect(html).not.toContain('--accent: #111111;');
  });

  it('drops a token that is not safe to write, rather than writing it', () => {
    // The boundary refuses this spec at persist time; a local one can still reach the renderer.
    const html = renderConnectedDemo(
      spec({ design: { accent: 'red; } html { display: none', ink: '#12211F' } }),
      ENGINE,
    );
    /*
     * Scoped to the STYLESHEET, which is the only place the value could do harm.
     *
     * Two looser assertions were wrong before this one. Checking the whole document for
     * `display: none` passes for the wrong reason, because the engine's own phone rules carry
     * `thead { display: none; }`. Checking the whole document for the injected text FAILS, because
     * the spec is embedded as JSON in the `demo-spec` script tag and so legitimately contains
     * whatever the spec said, escaped and inert. What must be true is narrower and is the real
     * property: the value never becomes CSS.
     */
    const style = html.slice(html.indexOf('<style>'), html.indexOf('</style>'));
    expect(style).not.toContain('display: none;\n}\n:root');
    expect(style).not.toContain('--accent: red');
    expect(style).toContain('--ink: #12211F;');
  });

  it('is deterministic: the same design twice is the same bytes', () => {
    const s = spec({ design: { accent: '#C20E1E', display: 'cambria' } });
    expect(renderConnectedDemo(s, ENGINE)).toBe(renderConnectedDemo(s, ENGINE));
  });

  it('produces different bytes for two different designs, which is the entire point', () => {
    const wallboard = renderConnectedDemo(spec({ design: { display: 'bahnschrift', accent: '#1F3A8A' } }), ENGINE);
    const chronicle = renderConnectedDemo(spec({ design: { display: 'sitka', accent: '#912018' } }), ENGINE);
    expect(wallboard).not.toBe(chronicle);
  });
});
