/**
 * THREE ROOMS, one per way of watching.
 *
 * D1 let a spec claim how its people watch their agents and made it pay for the claim. D2 made the
 * engine's 28 tokens settable and found that, until it was declared, `app.accent` never reached a
 * published demo at all. This is the join: an attention claim that has already been PROVEN true
 * against the spec's own events now chooses the design, so the room follows the business instead
 * of being picked.
 *
 * ## Why only three
 *
 * Wallboard, gate and chronicle are the three furthest apart. If the engine can hold these without
 * the layout falling over, it can hold the rest; if it cannot, finding that out across six
 * archetypes means six things to unpick instead of three. The other three return nothing and FALL
 * BACK to the engine's own look, which is a real answer and not a gap: a demo that cannot be given
 * a design it has earned should look like it always did, not like a half-applied theme.
 *
 * ## Why a derived design is a DEFAULT, never an override
 *
 * Precedence is: an explicit `app.design` first, then the archetype this spec's attention claim
 * earns, then the engine. A business that states its own colours has said something; an archetype
 * is only the engine's best inference from a claim. Inference must never beat a statement.
 *
 * ## What is deliberately not here
 *
 * Density, motion and layout grammar. The engine defines no custom properties for them, and
 * `demoEnginePhone.test.ts` asserts thirteen literal CSS rule substrings including exact padding
 * values, so tokenizing spacing is a fight with that gate for no gain until a token exists that
 * something reads. These three rooms are therefore distinguished by type, palette and chart
 * treatment, which is enough to make them unmistakable and is honest about what moved.
 *
 * Pure. No I/O. No DOM.
 */
import { DESIGN_TOKENS, type DesignToken, type FontStackName } from './designTokens';
import { ATTENTION_MODELS, type AttentionModelKind } from './attentionModel';

/** A complete design: every one of the engine's tokens, stated, with the reasons it was chosen. */
export interface DesignArchetype {
  kind: AttentionModelKind;
  label: string;
  /** Why this room looks like this at all, in one sentence a reader can disagree with. */
  why: string;
  /** Per token group, the reason. The seed of D6's justification gate, written while deciding. */
  reasons: Readonly<Record<string, string>>;
  tokens: Readonly<Record<DesignToken, string>>;
}

const WALLBOARD: DesignArchetype = {
  kind: 'wallboard',
  label: 'Wallboard',
  why: 'Nobody is sitting in front of this. It is read at a glance, from further away than a desk, '
    + 'by someone walking past who needs to know only whether anything is stuck.',
  reasons: {
    type: 'A condensed grotesque with lining figures, because the thing actually being read from '
      + 'across a room is a number, and a humanist face loses its counters at that distance. '
      + 'Rejected: the engine default pairing, which is tuned for a laptop at arm\'s length.',
    brand: 'A saturated blue at full strength. This is the one surface where the accent is doing '
      + 'work at distance rather than decorating a header. Rejected: a muted brand tint, which '
      + 'disappears under room lighting.',
    surface: 'Cool grey ground with white cards, so each tile reads as a separate object from four '
      + 'metres. Rejected: a flat single surface, which merges into one grey rectangle at distance.',
    text: 'Near-black ink and a deliberately dark muted, because grey secondary text is the first '
      + 'thing to fail at distance. Rejected: the softer muted the other rooms use.',
    status: 'Strong, separated status tones: the entire job of this screen is that a problem is '
      + 'visible without reading a word. Rejected: subtle tinted backgrounds.',
    chart: 'High-contrast series against a quiet grid, and an amber now-line, so the eye finds '
      + '"where are we" before it finds any value. Rejected: a soft series, unreadable at range.',
  },
  tokens: {
    accent: '#0B5FA5',
    'accent-ink': '#FFFFFF',
    rail: '#06304F',
    ground: '#EEF1F4',
    surface: '#FFFFFF',
    ink: '#0E1A24',
    muted: '#44535F',
    line: '#CBD5DD',
    wash: '#E4E9EE',
    'ok-bg': '#E3F0E6',
    'ok-ink': '#19551D',
    att: '#9A5308',
    'att-bg': '#FCF0DF',
    'att-ink': '#6B3A05',
    'att-line': '#EFD4AC',
    'bad-bg': '#FDECEA',
    'bad-ink': '#8C1D18',
    'live-bg': '#E6EEFA',
    'live-ink': '#10367A',
    demo: '#3B2A78',
    display: 'bahnschrift' as FontStackName,
    body: 'system' as FontStackName,
    series: '#0B5FA5',
    'series-soft': '#CFE0EF',
    grid: '#DEE5EB',
    now: '#9A5308',
    'chart-ink': '#0E1A24',
    'chart-muted': '#44535F',
  },
};

const GATE: DesignArchetype = {
  kind: 'gate',
  label: 'Gate',
  why: 'Work is waiting on a person, and the only question is what needs them. Everything that is '
    + 'not the decision should get quieter so the decision gets louder.',
  reasons: {
    type: 'A humanist face at a reading size, because this screen is read carefully by one person '
      + 'about to commit to something, not scanned. Rejected: the condensed face the wallboard '
      + 'uses, which signals urgency this room is trying to remove.',
    brand: 'A deep, desaturated teal. Calm rather than alarming, and distinct from the status '
      + 'tones so the accent never reads as a warning. Rejected: a red family accent, which would '
      + 'compete with the one thing on the page that is genuinely blocking.',
    surface: 'Near-white ground with soft lines and generous wash, so the page recedes and the '
      + 'pending item is the only thing with weight. Rejected: carded tiles, which give every '
      + 'item equal presence.',
    text: 'Softer muted than the wallboard, because secondary text here is genuinely secondary and '
      + 'should not compete. Rejected: the high-contrast muted, which flattens the hierarchy.',
    status: 'Low-saturation tinted backgrounds: an approval queue where every row shouts is a '
      + 'queue nobody reads. Rejected: the wallboard\'s strong tones.',
    chart: 'A restrained series on a pale grid. A chart here is context for a decision, not the '
      + 'subject. Rejected: a high-contrast series, which pulls the eye away from the queue.',
  },
  tokens: {
    accent: '#0F6E63',
    'accent-ink': '#FFFFFF',
    rail: '#0A4A42',
    ground: '#F5F7F6',
    surface: '#FFFFFF',
    ink: '#16231F',
    muted: '#5C6B66',
    line: '#DEE5E2',
    wash: '#EDF2F0',
    'ok-bg': '#E6F2EC',
    'ok-ink': '#11553F',
    att: '#8A5309',
    'att-bg': '#FBF2E3',
    'att-ink': '#633D06',
    'att-line': '#ECD8B4',
    'bad-bg': '#FBECEA',
    'bad-ink': '#8A1F17',
    'live-bg': '#EAF0F8',
    'live-ink': '#1B3B74',
    demo: '#3B2A78',
    display: 'corbel' as FontStackName,
    body: 'corbel' as FontStackName,
    series: '#0F6E63',
    'series-soft': '#D5E8E4',
    grid: '#E6ECEA',
    now: '#8A5309',
    'chart-ink': '#16231F',
    'chart-muted': '#5C6B66',
  },
};

const CHRONICLE: DesignArchetype = {
  kind: 'chronicle',
  label: 'Chronicle',
  why: 'This is read after the fact, by somebody catching up on what happened while they were '
    + 'away. It is an article about a week, not a console, and it should read like one.',
  reasons: {
    type: 'A serif for both display and body, with real italics and text figures. This is the one '
      + 'room whose content is sentences rather than values, and a serif is what sentences are set '
      + 'in. Rejected: the engine\'s grotesque pairing, which makes a narrative look like a status '
      + 'page and invites scanning instead of reading.',
    brand: 'A sienna drawn from print rather than from a UI palette, used sparingly. The accent is '
      + 'a mark on a page here, not a control. Rejected: a saturated blue, which reads as a link '
      + 'and makes every heading look clickable.',
    surface: 'A warm paper ground and an off-white page. Rejected: the cool grey the other rooms '
      + 'use, which is correct for a console and wrong for something read at length.',
    text: 'Warm near-black with a warm muted, so the text sits on the paper rather than on top of '
      + 'it. Rejected: the cool near-black, which fights the warm ground.',
    status: 'Muted, paper-compatible tints. A chronicle reports what happened; nothing in it is '
      + 'live, so nothing in it should look urgent. Rejected: the wallboard\'s signal tones, which '
      + 'would imply the reader can still act on a week-old event.',
    chart: 'Low-contrast series on a warm grid, sized as a figure inside an article. Rejected: a '
      + 'full-width high-contrast chart, which would become the subject of a page that is about '
      + 'the narrative.',
  },
  tokens: {
    accent: '#8A3324',
    'accent-ink': '#FFFFFF',
    rail: '#4A1B14',
    ground: '#F7F4EF',
    surface: '#FFFDFA',
    ink: '#241F1B',
    muted: '#655C54',
    line: '#E2DAD0',
    wash: '#F0EAE1',
    'ok-bg': '#EAF0E6',
    'ok-ink': '#36521F',
    att: '#8A5F0F',
    'att-bg': '#F8F0DC',
    'att-ink': '#60420A',
    'att-line': '#E8D7AE',
    'bad-bg': '#F8EAE6',
    'bad-ink': '#8A2B1C',
    'live-bg': '#EDEEF6',
    'live-ink': '#333A6B',
    demo: '#3B2A78',
    display: 'sitka' as FontStackName,
    body: 'cambria' as FontStackName,
    series: '#8A3324',
    'series-soft': '#EBD9D3',
    grid: '#EBE3D9',
    now: '#8A5F0F',
    'chart-ink': '#241F1B',
    'chart-muted': '#655C54',
  },
};

export const DESIGN_ARCHETYPES: ReadonlyArray<DesignArchetype> = [WALLBOARD, GATE, CHRONICLE];

/** The attention models that have a room. The rest fall back, on purpose; see the header. */
export const ARCHETYPE_KINDS: ReadonlyArray<AttentionModelKind> = DESIGN_ARCHETYPES.map((a) => a.kind);

/** Every model this engine knows, so a caller can see what is still unhoused. */
export const UNHOUSED_KINDS: ReadonlyArray<AttentionModelKind> = ATTENTION_MODELS
  .filter((k) => !ARCHETYPE_KINDS.includes(k));

/**
 * The design a proven attention claim earns, or null when this way of watching has no room yet.
 *
 * Null is a FALLBACK and not a failure: the caller renders the engine's own look, which is what
 * every demo has always looked like. The alternative, picking the nearest archetype, would dress a
 * ledger as a wallboard on the strength of a guess, which is the behaviour this whole ladder exists
 * to end.
 */
export function designForAttention(kind: unknown): Readonly<Record<string, string>> | null {
  const found = DESIGN_ARCHETYPES.find((a) => a.kind === kind);
  return found ? found.tokens : null;
}

export function archetypeFor(kind: unknown): DesignArchetype | null {
  return DESIGN_ARCHETYPES.find((a) => a.kind === kind) || null;
}

/* --------------------------------------------------------------- contrast, measured not claimed */

/** Relative luminance, per WCAG 2.1. */
function luminance(hex: string): number {
  const h = hex.replace('#', '');
  const full = h.length === 3 ? h.split('').map((c) => c + c).join('') : h;
  const channel = (i: number): number => {
    const v = parseInt(full.slice(i * 2, i * 2 + 2), 16) / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(0) + 0.7152 * channel(1) + 0.0722 * channel(2);
}

/**
 * The contrast ratio between two hex colours.
 *
 * Here rather than in a comment because a stated ratio is a number somebody made up. The
 * archetypes' tests compute this and fail on it, so "this palette is legible" is checkable instead
 * of being a claim in prose next to a colour nobody measured.
 */
export function contrastRatio(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/** The foreground/background pairs the engine actually puts next to each other. */
export const CONTRAST_PAIRS: ReadonlyArray<[DesignToken, DesignToken]> = [
  ['ink', 'surface'],
  ['ink', 'ground'],
  ['muted', 'surface'],
  ['accent-ink', 'accent'],
  ['ok-ink', 'ok-bg'],
  ['att-ink', 'att-bg'],
  ['bad-ink', 'bad-bg'],
  ['live-ink', 'live-bg'],
  ['chart-ink', 'surface'],
  ['chart-muted', 'surface'],
];

/** Guard: every archetype states every token, so a room is never half a room. */
export function missingTokens(a: DesignArchetype): DesignToken[] {
  return DESIGN_TOKENS.filter((t) => !a.tokens[t]);
}
