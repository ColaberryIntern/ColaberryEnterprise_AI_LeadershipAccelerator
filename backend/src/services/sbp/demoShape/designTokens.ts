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
 * persisted the parsed spec. The color worked in the student's local folder and in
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

/**
 * The 33 custom properties the engine's stylesheet actually defines. Nothing else is settable.
 *
 * Twenty-eight of them are color and type. The last five are TEMPO AND STAKES, added 5 Dec 2026,
 * and they exist because the first twenty-eight could not express the thing two of these
 * businesses differ in most. A dispatch wallboard and an audit ledger are not two palettes: one is
 * read across a room while things move, and the other is read closely while nothing does. Spacing
 * and duration carry that, and a recolored page cannot.
 */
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
  /*
   * DENSITY: four lengths, deliberately not a scale.
   *
   * A multiplier would have been fewer tokens and a worse contract. `--density: 1.4` means nothing
   * a reader can check, cannot be validated beyond "is a number", and makes every spacing in the
   * engine depend on a `calc()` a spec could influence. Four named lengths each say what they
   * govern, each validate as a bounded px value, and each can be read off a rendered page with a
   * ruler, which is the property that makes a design claim arguable rather than decorative.
   */
  'row-pad',
  'card-pad',
  'stack-gap',
  'measure',
  /*
   * MOTION: one duration, and one is the whole budget.
   *
   * The engine has exactly one transition declaration, so one token reaches all of it. Authoring
   * real motion (what animates, in what order, with what easing) is a separate rung and is not
   * attempted here: a spec that could name easing curves and per-element delays would be a
   * second grammar to validate for a gain nobody asked for. What this buys is that a sentinel's
   * state change is slow enough to notice and a ledger's is absent, which is the distinction that
   * was unexpressible.
   *
   * `prefers-reduced-motion` still wins, because it is a media query in the stylesheet and no
   * token value can reach past it. A spec cannot force motion on a reader who asked for none.
   */
  'motion',
] as const;
export type DesignToken = (typeof DESIGN_TOKENS)[number];

/** The two tokens whose value is a typeface stack. */
export const TYPE_TOKENS: ReadonlyArray<DesignToken> = ['display', 'body'];

/** The three tokens whose value is a length in px: padding and gap, the things a ruler measures. */
export const LENGTH_TOKENS: ReadonlyArray<DesignToken> = ['row-pad', 'card-pad', 'stack-gap'];

/** The one token whose value is a reading measure, in ch, because prose is measured in characters. */
export const MEASURE_TOKENS: ReadonlyArray<DesignToken> = ['measure'];

/** The one token whose value is a duration. */
export const DURATION_TOKENS: ReadonlyArray<DesignToken> = ['motion'];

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
 * A color, as a plain hex literal and nothing else.
 *
 * The engine's own defaults use `color-mix()`, and a spec may NOT: a function in a value is a
 * second grammar to validate, and `var()` or `url()` inside one is how a custom property stops
 * being inert. A spec states colors; the stylesheet keeps the mixing.
 */
const HEX = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;

/*
 * The three grammars the tempo and stakes tokens are allowed to speak, and why each is this narrow.
 *
 * Every one of these is substituted into the stylesheet wherever `var()` names it, so each is an
 * injection surface before it is a feature. The rule throughout is the same as `HEX`: a complete
 * value and nothing that could continue into another declaration. No function call, because a
 * function is a second grammar and `url()` inside a custom property is how a property stops being
 * inert. No whitespace, because a value with a space in it can carry a second value. No semicolon
 * and no brace, because those end a declaration and open a rule.
 *
 * The bounds are not arbitrary either. A padding of 400px or a measure of 9ch is not a design
 * decision, it is a broken page, and refusing it here means the engine cannot be made unreadable
 * by a spec that got its units wrong.
 */
const PX = /^(?:[0-9]|[1-5][0-9])px$/;          // 0 to 59px: spacing, not layout
const CH = /^(?:3[0-9]|[4-9][0-9]|1[0-1][0-9])ch$/; // 30 to 119ch: a readable measure
const DURATION = /^(?:0|0?\.[0-9]{1,2}|[1-2](?:\.[0-9])?)s$/; // 0s to 2s, and no longer

export interface DesignProblem {
  path: string;
  message: string;
}

/**
 * True only for a value this module would write into a stylesheet.
 *
 * Every branch tests a WHOLE-STRING pattern. That is load bearing rather than stylistic: a pattern
 * without both anchors matches a substring, so `10px; color: red` would pass a length check and
 * `#fff}` a color one, and the closed vocabulary would be a closed vocabulary of names with an
 * open grammar of values. `designTokens.test.ts` pins that with injection payloads for every kind.
 */
export function isDesignValue(token: DesignToken, value: unknown): boolean {
  if (typeof value !== 'string') return false;
  if (TYPE_TOKENS.includes(token)) return Object.prototype.hasOwnProperty.call(FONT_STACKS, value);
  if (LENGTH_TOKENS.includes(token)) return PX.test(value);
  if (MEASURE_TOKENS.includes(token)) return CH.test(value);
  if (DURATION_TOKENS.includes(token)) return DURATION.test(value);
  return HEX.test(value);
}

/** What kind of value a token takes, so a refusal can say what was expected instead of guessing. */
export function kindOf(token: DesignToken): 'typeface' | 'length' | 'measure' | 'duration' | 'color' {
  if (TYPE_TOKENS.includes(token)) return 'typeface';
  if (LENGTH_TOKENS.includes(token)) return 'length';
  if (MEASURE_TOKENS.includes(token)) return 'measure';
  if (DURATION_TOKENS.includes(token)) return 'duration';
  return 'color';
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

    const EXPECTED: Readonly<Record<ReturnType<typeof kindOf>, string>> = {
      typeface: `one of the typeface stacks this engine carries (${Object.keys(FONT_STACKS).join(', ')})`,
      length: 'a whole-pixel length from 0px to 59px, with no space, function or unit but px',
      measure: 'a reading measure from 30ch to 119ch',
      duration: 'a duration from 0s to 2s, such as 0s, .18s or 1.5s',
      color: 'a plain hex color; a spec states colors and the stylesheet does the mixing',
    };
    problems.push({
      path: at,
      message: `"${String(value)}" is not ${EXPECTED[kindOf(token)]}`,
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
      // Only the typefaces are a lookup. A length, a measure and a duration are already the value
      // the stylesheet wants, and mapping them through a table would be a table of identities.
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
  /*
   * Two groups added with the tempo and stakes tokens, 5 Dec 2026, and the distinctness bar rose
   * from 4 of 6 to 5 of 8 in the same change.
   *
   * That pairing is the whole point and was nearly missed. Adding groups without moving the bar
   * WEAKENS the gate silently: "four of six" is a demand that two thirds of the page differ, and
   * "four of eight" is a demand that half of it does. The bar is a fraction wearing the clothes of
   * a count, so a group added on its own is a bar lowered without anybody deciding to lower it.
   */
  density: ['row-pad', 'card-pad', 'stack-gap', 'measure'],
  motion: ['motion'],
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
