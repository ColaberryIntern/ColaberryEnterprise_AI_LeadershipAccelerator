import type { AnswerProfile, OpportunityCard } from '../../services/aliCardApi';

/**
 * SC4.1: what the opportunities screen shows, as pure functions so every rule is tested without a browser
 * (docs/synapse-connect/docs/06_EXPERIENCE_SPEC.md "Screen 2"). The server ranks and sizes; this file only presents.
 *
 * Three tags, each with its own words AND its own color, so color is never the only signal:
 *   mentioned "You mentioned this" (leaf), common "Common in your industry" (berry), own "You added this" (amber).
 */
export type ViewTag = OpportunityCard['tag'] | 'own';
export interface ViewCard extends Omit<OpportunityCard, 'tag'> { tag: ViewTag }
export interface Fact { icon: string; label: string }
export interface Segment { text: string; hit: boolean }

export const OWN_TAG_LABEL = 'You added this';
export const OWN_BLURB = 'A blueprint built around the problem you described.';
export const MAX_OWN_CHARS = 120;
const OWN_TITLE_CHARS = 34;
/** Phrases shorter than this are not highlighted: "AI" or "we" would light up half a sentence. */
const MIN_HIGHLIGHT_CHARS = 3;

/**
 * The visitor's sentence cut into plain and highlighted runs. A phrase is highlighted wherever it appears, any case;
 * overlapping or touching matches merge into one run. Text is never parsed as markup: the caller renders strings.
 */
export function highlightSegments(answer: string, phrases: ReadonlyArray<string | null | undefined>): Segment[] {
  const lower = answer.toLowerCase();
  const ranges: Array<[number, number]> = [];
  for (const raw of phrases) {
    const p = (raw ?? '').trim().toLowerCase();
    if (p.length < MIN_HIGHLIGHT_CHARS) continue;
    for (let at = lower.indexOf(p); at >= 0; at = lower.indexOf(p, at + p.length)) ranges.push([at, at + p.length]);
  }
  ranges.sort((a, b) => a[0] - b[0]);
  const merged: Array<[number, number]> = [];
  for (const r of ranges) {
    const last = merged[merged.length - 1];
    if (last && r[0] <= last[1]) last[1] = Math.max(last[1], r[1]);
    else merged.push([r[0], r[1]]);
  }
  const out: Segment[] = [];
  let pos = 0;
  for (const [s, e] of merged) {
    if (s > pos) out.push({ text: answer.slice(pos, s), hit: false });
    out.push({ text: answer.slice(s, e), hit: true });
    pos = e;
  }
  if (pos < answer.length || out.length === 0) out.push({ text: answer.slice(pos), hit: false });
  return out;
}

/** What was understood, in reading order. An unknown industry (industry_name null) claims no industry at all. */
export function factsOf(profile: AnswerProfile, cards: ReadonlyArray<ViewCard>): Fact[] {
  const facts: Fact[] = [];
  if (profile.industry_name) facts.push({ icon: 'ri-building-2-line', label: profile.industry_name });
  if (profile.size) facts.push({ icon: 'ri-group-line', label: profile.size });
  if (profile.place) facts.push({ icon: 'ri-map-pin-line', label: profile.place });
  for (const c of cards) if (c.tag === 'mentioned') facts.push({ icon: 'ri-focus-3-line', label: c.title });
  return facts;
}

/** The basis line under "I found 3 opportunities". */
export function basisLine(profile: AnswerProfile, cards: ReadonlyArray<ViewCard>): string {
  const where = profile.industry_name ? profile.industry_name.toLowerCase() : 'businesses like yours';
  return cards.some((c) => c.tag !== 'common')
    ? `Based on what you shared and common workflows in ${where}.`
    : `Based on common workflows in ${where}. Add your own below.`;
}

/** The phrases to highlight: what the server quoted from the answer, plus the size and place it read. */
export function understoodPhrases(profile: AnswerProfile, cards: ReadonlyArray<ViewCard>): string[] {
  return [profile.size, profile.place, ...cards.map((c) => c.quote)].filter((p): p is string => typeof p === 'string');
}

/** The visitor's own problem as a card: no range, because there is no library default to size it from. */
export function ownCard(text: string): ViewCard {
  const t = text.trim().replace(/\s+/g, ' ');
  let short = t;
  if (t.length > OWN_TITLE_CHARS) {
    const cut = t.slice(0, OWN_TITLE_CHARS - 2);
    const space = cut.lastIndexOf(' ');
    // Cut at a word boundary unless the first word alone is longer than the limit.
    short = `${(t[OWN_TITLE_CHARS - 2] === ' ' || space <= 0 ? cut : cut.slice(0, space)).trim()}...`;
  }
  return {
    rank: 1, key: null, title: short.charAt(0).toUpperCase() + short.slice(1), blurb: OWN_BLURB,
    tag: 'own', tag_label: OWN_TAG_LABEL, quote: null, range: null, unit: null,
  };
}

/** "I have a different problem": the visitor's own goes first, exactly three stay, ranks follow the new order. */
export function withOwnFirst(cards: ReadonlyArray<ViewCard>, own: ViewCard): ViewCard[] {
  return [own, ...cards].slice(0, 3).map((c, i) => ({ ...c, rank: i + 1 }));
}

/** $27,000 reads as $27K: the server already rounds to the nearest thousand. */
export function formatThousands(n: number): string {
  return n >= 1000 ? `$${Math.round(n / 1000).toLocaleString('en-US')}K` : `$${Math.round(n).toLocaleString('en-US')}`;
}

/** Reduced motion, read when needed. No matchMedia (an old browser, a test DOM) means motion is allowed. */
export function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}
