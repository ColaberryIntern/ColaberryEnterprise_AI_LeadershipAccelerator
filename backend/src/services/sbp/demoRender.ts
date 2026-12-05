import { DemoSpecSchema, validateDemoSpecShape, type SpecProblem } from './demoSpec/contract';
import { resolveDesign } from './demoShape/designTokens';
import { designForAttention } from './demoShape/designArchetypes';
import { registerTokens } from './demoShape/designRegisters';
import { chooseAttentionModel, chooseRegister } from './demoShape/designChoice';

/**
 * demoRender - put a demo spec inside the demo engine and return one servable HTML document.
 *
 * ## Why this is a pure function
 *
 * Everything this does is string work: validate, serialize, substitute. Keeping it free of I/O
 * means the public route (which serves it to anyone holding a link) is testable without a
 * database, and means the same spec provably produces the same bytes. The route's job is to find
 * the project and decide whether the link resolves; this module's job is only to render, and it
 * refuses rather than guesses when the input is wrong.
 *
 * ## Why not reuse the kit's `build-standalone.mjs`
 *
 * The kit ships a builder that does the same substitution inside a student's own repository. It
 * escapes `</` so a spec string cannot close the script tag early. That is correct for the file a
 * student double-clicks. This module serves UNAUTHENTICATED traffic from our own domain, so it
 * escapes every `<`, which is strictly stronger and removes the need to reason about whether the
 * HTML tokenizer's script-data-escaped states can be reached through `<!--`. The two are allowed
 * to differ; they are not allowed to differ by accident, which is why the reason is written here.
 */

/** The empty slot the engine ships with. Byte-exact, including the `{}`. */
export const DEMO_SPEC_SLOT = '<script type="application/json" id="demo-spec">{}</script>';

/** The engine's shipped title, replaced with the app's name at render time. */
export const DEMO_TITLE_SLOT = '<title>Connected demo</title>';

/**
 * Where the business's own design goes, inside the engine's stylesheet.
 *
 * ## Why the slot is the whole comment and not just the marker
 *
 * The safety property for this change is that a spec stating no design renders what it rendered
 * before the design layer existed. "Renders the same" is easy to assert and easy to be wrong
 * about, so this is built to be byte exact instead: the slot is BOTH comment lines and the newline
 * after them, and when there is no design the whole thing is removed. Nothing new is left behind,
 * not even an explanatory comment or a blank line, so the output is the bytes that shipped before.
 * That is checkable by reconstructing the old engine from the new one, which is what the test does.
 *
 * ## Why it sits where it sits in the file
 *
 * After both light `:root` blocks, so a stated token beats the engine's default. Before the
 * `prefers-color-scheme: dark` block, so dark mode keeps the engine's own coherent dark theme
 * rather than being handed a light surface color by a spec that only thought about one mode. The
 * eight tokens dark does not override, the accent family and the two typefaces, therefore apply in
 * both modes, which is the right answer: a brand color is not a lighting condition.
 */
export const DEMO_DESIGN_SLOT = [
  "/* The business's own design, or nothing at all. Why it sits HERE: DEMO_DESIGN_SLOT, demoRender.ts. */",
  '/* __DEMO_DESIGN__ */',
  '',
].join('\n');

export class DemoRenderError extends Error {
  readonly name = 'DemoRenderError';

  constructor(
    readonly error_class: 'DemoSpecInvalid' | 'DemoEngineUnusable',
    message: string,
    readonly problems: SpecProblem[] = [],
  ) {
    super(message);
  }
}

/**
 * Recursively sort object keys.
 *
 * `demo_spec` comes back from a JSONB column, and Postgres does not promise the key order it
 * stored. Without this, the same logical spec could render different bytes on different reads,
 * which would quietly break caching, ETags, and any test asserting determinism. Arrays are left
 * alone: their order is the producer's meaning, not an implementation detail (the engine renders
 * `events` in exactly the order it is given).
 */
function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (value && typeof value === 'object') {
    // `Object.create(null)`, not `{}`. On a normal object literal, `sorted['__proto__'] = v` sets
    // the prototype instead of creating an own property, so a spec with a screen named
    // `__proto__` had that screen silently vanish from the rendered demo. A null-prototype object
    // has no `__proto__` setter to hit, so the key is stored like any other.
    const sorted = Object.create(null) as Record<string, unknown>;
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      sorted[key] = sortKeys((value as Record<string, unknown>)[key]);
    }
    return sorted;
  }
  return value;
}

/**
 * Make a JSON string safe to sit inside a `<script>` element.
 *
 * `<` cannot appear outside a string in JSON, and `<` parses back to `<`, so replacing every
 * one of them changes nothing a reader of the spec would notice while making `</script>`
 * unreachable. U+2028 and U+2029 are escaped as well: they are legal in JSON text but are line
 * terminators to a JavaScript parser, and this document is read by both.
 */
function escapeForScriptTag(json: string): string {
  return json
    .replace(/</g, '\\u003c')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Render one demo.
 *
 * Throws `DemoRenderError` rather than returning a partial page. A demo that renders with a
 * half-valid spec is worse than one that does not render: the viewer cannot tell which parts of
 * what they are looking at the system actually stood behind.
 *
 * Note what this does NOT check. `demoSpec/contentPolicy.ts` decides whether a spec contains
 * restricted project data, and that check belongs at the WRITE boundary, where the project row is
 * in hand to compare against. By the time a spec reaches this function there is nothing left to
 * compare it to, so a check here could only ever be a weaker guess.
 *
 * @param spec       the demo spec, as stored on `projects.demo_spec`
 * @param engineHtml the engine asset, from `demoKitFiles()`
 */
/**
 * Stamp a CSP nonce onto every `<script` in a TRUSTED template.
 *
 * ## Why this exists at all
 *
 * The engine ships its JavaScript inline, and the API sends Helmet's `script-src 'self'`. An
 * inline script is not `'self'`, so the browser blocked it and the public demo rendered a banner
 * above a permanent "Loading the demo..." - a 200 response, correct bytes on the wire, and a page
 * that never came up. Found by opening the deployed URL in a real browser on 2026-11-22; no test
 * that asserts on HTML strings can see this, because the bytes were right and the POLICY was not.
 *
 * ## Why the template and not the rendered page
 *
 * This runs BEFORE the spec is injected, and it must stay that way. The spec is student data: a
 * label reading `<script` is not an attack, but stamping it would edit the JSON payload, so a
 * regex over the finished page would corrupt data in the one case nobody would think to test.
 * Here the input is a repo-versioned constant with a known script count.
 *
 * Refuses rather than returning the input unchanged when there is nothing to stamp or the
 * template is already stamped: a silent no-op here is the blank page coming back, and double
 * stamping would emit two `nonce` attributes on one tag.
 */
export function withScriptNonce(engineHtml: string, nonce: string): string {
  if (!/^[A-Za-z0-9+/_-]{16,}={0,2}$/.test(nonce)) {
    throw new DemoRenderError('DemoEngineUnusable', 'the CSP nonce is not a plausible nonce');
  }
  if (/<script[^>]*\snonce=/i.test(engineHtml)) {
    throw new DemoRenderError('DemoEngineUnusable', 'the engine asset is already nonce-stamped');
  }
  const expected = (engineHtml.match(/<script\b/gi) || []).length;
  if (!expected) {
    throw new DemoRenderError('DemoEngineUnusable', 'the engine asset carries no script tag');
  }
  let stamped = 0;
  const out = engineHtml.replace(/<script\b/gi, () => {
    stamped += 1;
    return `<script nonce="${nonce}"`;
  });
  if (stamped !== expected) {
    throw new DemoRenderError(
      'DemoEngineUnusable',
      `nonce stamped ${stamped} of ${expected} script tags`,
    );
  }
  return out;
}

export function renderConnectedDemo(spec: unknown, engineHtml: string, nonce?: string): string {
  const problems = validateDemoSpecShape(spec);
  if (problems.length) {
    throw new DemoRenderError(
      'DemoSpecInvalid',
      `demo spec failed its contract: ${problems.map((p) => p.path).join(', ')}`,
      problems,
    );
  }

  // Parse rather than cast: `validateDemoSpecShape` proves the shape, and this gives us the
  // narrowed value to read `app.name` from without an `as`.
  const parsed = DemoSpecSchema.parse(spec);

  // Stamped BEFORE the spec goes in, so the nonce can only ever touch the repo's own template.
  // See `withScriptNonce` for why doing this to the finished page would be a data bug.
  const template = nonce ? withScriptNonce(engineHtml, nonce) : engineHtml;
  const nonceAttr = nonce ? ` nonce="${nonce}"` : '';
  // The slot as it looks AFTER stamping. Deriving it from the one constant rather than writing a
  // second literal means the two cannot drift apart.
  const slot = nonce ? DEMO_SPEC_SLOT.replace('<script ', `<script${nonceAttr} `) : DEMO_SPEC_SLOT;

  if (!template.includes(slot)) {
    throw new DemoRenderError(
      'DemoEngineUnusable',
      'the engine asset has no empty demo-spec slot, so there is nowhere to put the spec',
    );
  }

  const json = escapeForScriptTag(JSON.stringify(sortKeys(parsed)));
  let html = template.replace(
    slot,
    // A function, not a string: `$&` and `$1` in a spec value would otherwise be interpreted as
    // replacement patterns, silently corrupting the JSON.
    () => `<script${nonceAttr} type="application/json" id="demo-spec">${json}</script>`,
  );

  /*
   * The design, as a `:root` block, or nothing at all.
   *
   * Nothing untrusted reaches the stylesheet. `resolveDesign` only emits the 28 property names the
   * engine defines, colors have already been matched against a hex pattern, and a typeface is
   * looked up BY NAME in this repo's own table, so the font stack written here is ours and never
   * the spec's text. That is why there is no escaping step: there is nothing to escape, and a
   * value that would have needed escaping was refused at `persistConnectedDemoSpec`.
   *
   * `app.accent` is treated as shorthand for the accent token so the field that has been written
   * by the scaffold all along keeps working, and an explicit `design.accent` wins over it.
   */
  if (html.includes(DEMO_DESIGN_SLOT)) {
    /*
     * Precedence: a stated design, then the room this spec's attention claim has EARNED, then the
     * engine's own look.
     *
     * The archetype is a default and never an override. A business that states its own colors has
     * said something; an archetype is the engine's inference from a claim, and an inference must
     * not beat a statement. An attention model with no room yet returns null and the spec renders
     * exactly as it always has, which is a real answer rather than a gap: a half-applied theme
     * would be worse than the look every demo already has.
     */
    const stated = Boolean(parsed.app.design);
    /*
     * The claim, stated if the spec says one and DERIVED from the spec's own content if not.
     *
     * The derivation is the whole reason any of this is visible. Measured against the live
     * database on 4 Dec 2026: of five published specs, zero stated an attention model, zero
     * stated a register, zero stated a design and zero stated an accent. D1 through D3 were
     * merged, live, and dressing nothing, because the pipeline that writes specs emits
     * `operating_model` and nothing else. Without these two lines the ladder is plumbing with
     * nothing flowing through it.
     *
     * Order matters and is the same rule as everywhere else on this path: a STATED claim beats a
     * derived one, because inference must never overrule a statement. `designChoice` holds the
     * reasoning and does not lower either evidence bar; see its docblock.
     */
    const claimed = parsed.app.attention_model?.kind
      ?? chooseAttentionModel({ events: parsed.events as never })?.kind;
    const earned = stated ? null : designForAttention(claimed);
    /*
     * The trade, layered over the room.
     *
     * Only ever ON TOP of an earned room and never on its own: a register sets seven tokens, so
     * applying it to the engine's default would produce a page wearing one trade's typefaces and
     * another's everything else, which is the half-applied theme this ladder refuses. It is also
     * dropped entirely when a design is stated, for the same reason the archetype is.
     */
    const traded = parsed.app.register?.kind ?? chooseRegister(parsed)?.kind;
    const trade = earned ? registerTokens(traded) : null;
    const tokens = resolveDesign({
      ...(earned || {}),
      ...(trade || {}),
      ...(parsed.app.accent ? { accent: parsed.app.accent } : {}),
      ...(parsed.app.design || {}),
    });
    const declarations = tokens.map((t) => `  ${t.property}: ${t.value};`).join('\n');
    const block = tokens.length ? `:root {\n${declarations}\n}\n` : '';
    html = html.replace(DEMO_DESIGN_SLOT, () => block);
  }

  if (html.includes(DEMO_TITLE_SLOT)) {
    html = html.replace(
      DEMO_TITLE_SLOT,
      () => `<title>${escapeHtml(parsed.app.name)} demo (simulated)</title>`,
    );
  }

  return html;
}
