/**
 * THE DESIGN A SPEC IS ALLOWED TO ASK FOR, and the values it is allowed to ask for it in.
 *
 * ## Why this exists
 *
 * `operatingModel.ts` says what shape the WORK is, and the screens follow it. `attentionModel.ts`
 * says what shape the WATCHING is. This is the layer the second one finally reaches: the thing that
 * turns a claim about how people watch their agents into a room that looks different.
 *
 * Measured against the shipped engine before this landed: 28 design tokens, and on the PUBLISHED
 * route exactly zero of them varied per business. Not one, zero. `app.accent` was written by the
 * scaffold, instructed by the platform build prompt, and read by the engine's `boot()`, but it was
 * never declared in `DemoSpecSchema`, which is a closed object, so Zod stripped it before the store
 * persisted the parsed spec. The colour worked in the student's local folder and in
 * `standalone.html`, both of which read the spec off disk and never meet the contract, and it was
 * silently the engine default on every link anyone actually shared. Three producers, one consumer,
 * and a closed schema in between that nobody had told about the field.
 *
 * So the first thing this module does is make the lever real, and the second is give it company.
 *
 * ## Why the vocabulary is closed
 *
 * A spec is untrusted input. These values are written into CSS custom properties, and a custom
 * property is not an inert string: it is substituted wherever `var()` appears, including inside
 * `url()` in some contexts. An open map of name to string would be a stylesheet injection point
 * dressed as a feature. So both halves are closed: a name must be one of the 28 the engine
 * actually defines, and a value must match the narrow grammar for that name's kind.
 *
 * Unknown name, or a value outside the grammar, is REFUSED with the offending token named. It is
 * not dropped quietly, because dropping quietly is the defect this module was written to end.
 *
 * ## Why the typefaces come from a list and not from the spec's own words
 *
 * Embedding or self-hosting a typeface is a decision Ali owns and has not made, so this does not
 * make one: `FONT_STACKS` is a closed set of stacks built only from faces that are already present
 * on the machines these demos are read on, plus the generic fallbacks the engine already uses.
 * Choosing one adds no network request, no font bytes to the kit, and no licensing surface. What it
 * buys is that a clinical ledger and a dispatch wallboard stop being set in the same two faces.
 *
 * Pure. No I/O. No DOM.
 */

/** The 28 custom properties the engine's stylesheet actually defines. Nothing else is settable. */
export const DESIGN_TOKENS = [
  'accent',
  'accent-ink',
  'rail',
  'ground',
  'surface',
  'ink',
  'muted',
  'line',
  'wash',
  'ok-bg',
  'ok-ink',
  'att',
  'att-bg',
  'att-ink',
  'att-line',
  'bad-bg',
  'bad-ink',
  'live-bg',
  'live-ink',
  'demo',
  'display',
  'body',
  'series',
  'series-soft',
  'grid',
  'now',
  'chart-ink',
  'chart-muted',
] as const;
export type DesignToken = (typeof DESIGN_TOKENS)[number];

/** The two tokens whose value is a typeface stack. Every other token is a colour. */
export const TYPE_TOKENS: ReadonlyArray<DesignToken> = ['display', 'body'];

/**
 * The typeface stacks a spec may choose between.
 *
 * Every family here either ships with Windows and macOS or is a generic the engine already names,
 * so a choice costs no download and no licence. The pairing matters more than the family: a
 * demo read across a room wants a face that holds at 34px on a tile, and one read like an article
 * wants a face with real italics and a text figure.
 */
export const FONT_STACKS: Readonly<Record<string, string>> = {
  /* The engine's own two, so "the design today" is expressible as a design. */
  grotesk_display: '"Space Grotesk", Inter, system-ui, sans-serif',
  inter_body: 'Inter, system-ui, -apple-system, "Segoe UI", sans-serif',
  /* Industrial and logistics: condensed, numeric, holds at a distance. */
  bahnschrift: 'Bahnschrift, "DIN Alternate", "Segoe UI", system-ui, sans-serif',
  /* Clinical and civic: humanist, quiet, long-form legible. */
  corbel: 'Corbel, Candara, Optima, system-ui, sans-serif',
  /* Legal and financial: a serif with a text figure, for a ledger that is read not scanned. */
  constantia: 'Constantia, "Iowan Old Style", Georgia, serif',
  cambria: 'Cambria, Georgia, "Times New Roman", serif',
  /* Editorial chronicle: a bookish serif with real italics. */
  sitka: '"Sitka Text", Constantia, Georgia, serif',
  /* Hospitality and field: friendlier, rounder, still a system face. */
  trebuchet: '"Trebuchet MS", Candara, system-ui, sans-serif',
  /* Anything where a figure must line up under another figure. */
  consolas: 'Consolas, "SF Mono", "Cascadia Mono", ui-monospace, monospace',
  /* The honest default: whatever this reader's system already prefers. */
  system: 'system-ui, -apple-system, "Segoe UI", sans-serif',
};
export type FontStackName = keyof typeof FONT_STACKS;

/**
 * A colour, as a plain hex literal and nothing else.
 *
 * The engine's own defaults use `color-mix()`, and a spec may NOT: a function in a value is a
 * second grammar to validate, and `var()` or `url()` inside one is how a custom property stops
 * being inert. A spec states colours; the stylesheet keeps the mixing.
 */
const HEX = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;

export interface DesignProblem {
  path: string;
  message: string;
}

/** True only for a value this module would write into a stylesheet. */
export function isDesignValue(token: DesignToken, value: unknown): boolean {
  if (typeof value !== 'string') return false;
  if (TYPE_TOKENS.includes(token)) return Object.prototype.hasOwnProperty.call(FONT_STACKS, value);
  return HEX.test(value);
}

/**
 * Validate a spec's `app.design` block.
 *
 * Returns problems rather than throwing, so the caller can refuse with every offending token named
 * at once instead of one per round trip. An absent block is not a problem: a spec that asks for no
 * design gets the design the engine always had, which is the property that makes this safe to ship.
 */
export function validateDesign(design: unknown): DesignProblem[] {
  const problems: DesignProblem[] = [];
  if (design === undefined || design === null) return problems;

  if (typeof design !== 'object' || Array.isArray(design)) {
    return [{ path: 'app.design', message: 'must be an object mapping token names to values' }];
  }

  const entries = Object.entries(design as Record<string, unknown>);
  if (!entries.length) {
    return [{
      path: 'app.design',
      message: 'is empty; omit it entirely rather than stating a design of nothing',
    }];
  }

  for (const [name, value] of entries) {
    const at = `app.design.${name}`;
    if (!(DESIGN_TOKENS as readonly string[]).includes(name)) {
      problems.push({
        path: at,
        message: `"${name}" is not a token this engine defines (${DESIGN_TOKENS.length} available)`,
      });
      continue;
    }
    const token = name as DesignToken;
    if (isDesignValue(token, value)) continue;

    problems.push({
      path: at,
      message: TYPE_TOKENS.includes(token)
        ? `"${String(value)}" is not one of the typeface stacks this engine carries (${Object.keys(FONT_STACKS).join(', ')})`
        : `"${String(value)}" is not a plain hex colour; a spec states colours and the stylesheet does the mixing`,
    });
  }

  return problems;
}

/**
 * Turn a validated block into the custom properties the engine should set, with the typeface names
 * resolved to their stacks.
 *
 * Invalid entries are dropped here rather than guessed at, because this runs AFTER the boundary
 * has already refused an invalid block: anything still wrong at this point came from a spec that
 * never met the contract (a student's local folder, or `standalone.html`), and a local demo should
 * degrade to the engine default rather than refuse to open.
 */
export function resolveDesign(design: unknown): Array<{ property: string; value: string }> {
  if (!design || typeof design !== 'object' || Array.isArray(design)) return [];
  const out: Array<{ property: string; value: string }> = [];
  for (const token of DESIGN_TOKENS) {
    const value = (design as Record<string, unknown>)[token];
    if (!isDesignValue(token, value)) continue;
    out.push({
      property: `--${token}`,
      value: TYPE_TOKENS.includes(token) ? FONT_STACKS[value as string] : (value as string),
    });
  }
  return out;
}

/**
 * How many token GROUPS two designs differ in.
 *
 * This is the measurement that was missing. Every demo this pipeline produced looked alike for
 * months, and the reason it went unnoticed for months is that nothing ever compared two of them.
 * A count of differing tokens would be the wrong measure, because a palette shifted by one shade
 * would score high while reading as the same room; what matters is whether the GROUPS differ, so
 * this counts groups and the distinctness gate in D8 asserts a floor on it.
 */
export const TOKEN_GROUPS: Readonly<Record<string, ReadonlyArray<DesignToken>>> = {
  type: ['display', 'body'],
  brand: ['accent', 'accent-ink', 'rail', 'demo'],
  surface: ['ground', 'surface', 'wash', 'line'],
  text: ['ink', 'muted'],
  status: ['ok-bg', 'ok-ink', 'att', 'att-bg', 'att-ink', 'att-line', 'bad-bg', 'bad-ink', 'live-bg', 'live-ink'],
  chart: ['series', 'series-soft', 'grid', 'now', 'chart-ink', 'chart-muted'],
};

export function differingGroups(a: unknown, b: unknown): string[] {
  const left = new Map(resolveDesign(a).map((d) => [d.property, d.value]));
  const right = new Map(resolveDesign(b).map((d) => [d.property, d.value]));
  const differing: string[] = [];
  for (const [group, tokens] of Object.entries(TOKEN_GROUPS)) {
    const moved = tokens.some((t) => left.get(`--${t}`) !== right.get(`--${t}`));
    if (moved) differing.push(group);
  }
  return differing;
}
