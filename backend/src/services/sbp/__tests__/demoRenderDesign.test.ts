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
import { ATTENTION_MODELS } from '../demoShape/attentionModel';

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
     * moves the slot past the dark block, a business that states a surface color silently breaks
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

  it('holds for a spec that states an operating model, which says nothing about the design', () => {
    /*
     * `operating_model` decides the SCREENS and must never reach the stylesheet, so a spec that
     * states one and nothing else still renders the bytes that shipped before.
     *
     * This test used to pass an `attention_model` as well, asserting that neither pulled in a
     * design. That assumption was true when it was written and is now deliberately false: D3 gives
     * a proven attention claim a room. The old wording would have failed as "a regression" while
     * describing the feature, so it is narrowed to the claim that is still true, and the new
     * behavior is covered below.
     */
    const rich = spec({
      operating_model: { kind: 'dispatch', why: 'Shifts move.', evidence: [{ entity: 'shift' }] },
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

describe('a proven attention claim earns a room', () => {
  const claimed = (kind: string, app: Record<string, unknown> = {}) => spec({
    attention_model: { kind, why: 'Read across the floor.', evidence: ['no_approvals'] },
    ...app,
  });

  it('dresses a wallboard in the wallboard room', () => {
    const html = renderConnectedDemo(claimed('wallboard'), ENGINE);
    expect(html).toContain(`--display: ${FONT_STACKS.bahnschrift};`);
    expect(html).toContain('--accent: #0B5FA5;');
  });

  it('gives three different claims three visibly different rooms', () => {
    const style = (kind: string) => {
      const html = renderConnectedDemo(claimed(kind), ENGINE);
      return html.slice(html.indexOf('<style>'), html.indexOf('</style>'));
    };
    const rooms = ['wallboard', 'gate', 'chronicle'].map(style);
    expect(new Set(rooms).size).toBe(3);
    expect(rooms[0]).toContain(FONT_STACKS.bahnschrift);
    expect(rooms[1]).toContain(FONT_STACKS.corbel);
    expect(rooms[2]).toContain(FONT_STACKS.sitka);
  });

  it('gives all six ways of watching six different rooms, with none falling back', () => {
    /*
     * This replaces a D3 test that used `ledger` as the example of a claim with NO room, asserting
     * it rendered the pre-change bytes. True when written, deliberately false now: D4 houses the
     * last three. The fallback assertion did not just get deleted, because the behavior still
     * matters. It moved to where it can still be exercised: `designArchetypes.test.ts` proves a
     * kind from outside the vocabulary returns null. It cannot be proved from here any more,
     * because `attention_model.kind` is a closed enum and a spec carrying an unknown kind does
     * not survive the contract to reach the renderer at all.
     */
    const styles = ATTENTION_MODELS.map((kind) => {
      const html = renderConnectedDemo(claimed(kind), ENGINE);
      return html.slice(html.indexOf('<style>'), html.indexOf('</style>'));
    });
    expect(new Set(styles).size).toBe(ATTENTION_MODELS.length);
    for (const style of styles) expect(style).toContain(':root {\n  --accent:');
  });

  it('lets a STATED design beat the room the claim earned, because inference never beats a statement', () => {
    const html = renderConnectedDemo(claimed('wallboard', { design: { display: 'sitka' } }), ENGINE);
    expect(html).toContain(`--display: ${FONT_STACKS.sitka};`);
    expect(html).not.toContain(`--display: ${FONT_STACKS.bahnschrift};`);
  });

  it('drops the whole earned room when a design is stated, rather than blending the two', () => {
    // A half-archetype is a room nobody designed. Stating any design opts out of the archetype.
    const html = renderConnectedDemo(claimed('wallboard', { design: { display: 'sitka' } }), ENGINE);
    expect(html).not.toContain('--rail: #06304F;');
  });

  it('lets a stated accent override the room, so a brand mark survives its archetype', () => {
    const html = renderConnectedDemo(claimed('wallboard', { accent: '#C20E1E' }), ENGINE);
    expect(html).toContain('--accent: #C20E1E;');
    expect(html).toContain('--rail: #06304F;');
  });

  it('still renders the pre-change bytes for a spec with no claim and no design', () => {
    expect(renderConnectedDemo(spec(), ENGINE)).toBe(renderConnectedDemo(spec(), ENGINE_BEFORE));
  });
});

describe('a trade only ever dresses a room, never the engine default', () => {
  const REGISTER = {
    kind: 'clinical' as const,
    why: 'Nurses read it.',
    evidence: ['patient'],
  };

  it('ignores a proven register when no attention claim earned a room', () => {
    /*
     * Found by mutation: deleting the `earned ?` guard in `demoRender` so the register applied on
     * its own left the whole suite green, which means nothing anywhere was holding the rule.
     *
     * The rule matters because a register sets SEVEN tokens: both typefaces, the accent family
     * and the chart series. Applied over the engine's own default, the page would wear one
     * trade's typefaces and accent on top of the stock surfaces, text weights and status tones,
     * which is precisely the half-dressed room this ladder exists to stop. A spec can legitimately
     * reach here in that state, because `validateRegister` checks the trade's evidence and has no
     * business demanding an attention claim as well, so the renderer is where the rule lives.
     */
    const traded = spec({ register: REGISTER });
    expect(renderConnectedDemo(traded, ENGINE)).toBe(renderConnectedDemo(traded, ENGINE_BEFORE));
  });

  it('applies the trade once a claim HAS earned a room, so the guard is not just off', () => {
    // The other half of the same rule. Without this, deleting the register layer entirely would
    // satisfy the test above, and the guard would be indistinguishable from the feature's absence.
    const dressed = spec({
      attention_model: { kind: 'wallboard', why: 'Read across the floor.', evidence: ['no_approvals'] },
      register: REGISTER,
    });
    const html = renderConnectedDemo(dressed, ENGINE);
    expect(html).toContain(`--display: ${FONT_STACKS.corbel};`);
    expect(html).not.toContain(`--display: ${FONT_STACKS.bahnschrift};`);
    /*
     * The room it is layered on survives underneath. Asserted on the GROUND, not the rail: the
     * rail is one of the seven tokens a register owns, so the clinical rail legitimately replaces
     * the wallboard's. The first version of this assertion checked the rail and failed, which was
     * the assertion being wrong rather than the layering, and it is worth leaving the reason here
     * because "the room survives" is easy to check against a token the trade was always going to
     * take. The ground is the wallboard's own cool gray and no register may touch it.
     */
    expect(html).toContain('--ground: #EEF1F4;');
    expect(html).toContain('--accent: #15707F;');
  });

  it('drops the trade too when a design is stated, for the same reason it drops the room', () => {
    const stated = spec({
      attention_model: { kind: 'wallboard', why: 'Read across the floor.', evidence: ['no_approvals'] },
      register: REGISTER,
      design: { display: 'sitka' },
    });
    const html = renderConnectedDemo(stated, ENGINE);
    expect(html).toContain(`--display: ${FONT_STACKS.sitka};`);
    expect(html).not.toContain(`--display: ${FONT_STACKS.corbel};`);
  });
});
