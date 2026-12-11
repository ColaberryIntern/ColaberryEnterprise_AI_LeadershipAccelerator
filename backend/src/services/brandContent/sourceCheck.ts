import { findInventedSpecifics } from '../content/composerDraftService';

/**
 * The source-line check (BE3.4, BCE-16): "no invented facts" made checkable.
 *
 * The drafter returns, for every sentence with a number, a name or a date, the line of the idea it came
 * from. This module checks that claim instead of trusting it:
 *   - a factual sentence with no cited line fails;
 *   - a cited line that is not actually in the idea's text fails (the model cannot cite what it made up);
 *   - every digit run and every name in the sentence must appear in the cited line.
 * Then the composer's own findInventedSpecifics (prices, times, dates, capacity, percentages) runs against
 * the whole idea as a second reader. For this brand it is a blocker, not a hint (the ticket's correction).
 *
 * Whatever fails is not deleted: the specific is wrapped as `[check: 40%]`, a visible placeholder. The
 * brand's placeholder rule (brandContentRules.ts) then refuses approval until Ali resolves it, which is
 * BCE-16's "missing facts appear as [placeholder]". Pure, no I/O.
 */

export interface SourceClaim { sentence: string; source_line: string }
export interface SourceProblem { sentence: string; tokens: string[]; why: 'no_source_line' | 'line_not_in_source' | 'not_in_line' | 'invented_specific' }
export interface SourceCheck { ok: boolean; body: string; problems: SourceProblem[] }

const MONTHS = 'january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec';
const DAYS = 'monday|tuesday|wednesday|thursday|friday|saturday|sunday';
const DATE_WORDS = `${MONTHS}|${DAYS}|today|tomorrow|yesterday`;
const DATE_WORD = new RegExp(`\\b(?:${DATE_WORDS})\\b`, 'gi');
const IS_DATE_WORD = new RegExp(`^(?:${DATE_WORDS})$`, 'i');
/** Words that are capitalized but are not someone else's name: the brand's own words and common terms. */
const NOT_A_NAME = new Set(['i', 'ai', 'colaberry', 'linkedin', 'split', 'the', 'work', 'ok', 'api', 'ceo', 'cfo', 'coo', 'cto', 'pdf', 'crm', 'erp', 'it', 'hr', 'q1', 'q2', 'q3', 'q4']);

const norm = (s: string): string => s.toLowerCase().replace(/[’']/g, "'").replace(/\s+/g, ' ').trim();
const stripPlaceholders = (s: string): string => s.replace(/\[[^\]\n]*\]/g, ' ');
const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Sentences of a post: split on . ! ? followed by space, and on line breaks. */
export function sentencesOf(body: string): string[] {
  return body.split(/\n+/).flatMap((line) => line.split(/(?<=[.!?])\s+/)).map((s) => s.trim()).filter(Boolean);
}

/** The specifics in a sentence that need a source: digit runs, date words, and names. */
export function specificsOf(sentence: string): string[] {
  const s = stripPlaceholders(sentence);
  const out: string[] = [];
  for (const m of s.match(/\d[\d,.:]*\d|\d/g) ?? []) out.push(m.replace(/[,.]+$/, ''));
  for (const m of s.match(DATE_WORD) ?? []) out.push(m);
  const words = s.split(/\s+/);
  words.forEach((w, i) => {
    const word = w.replace(/^[^A-Za-z]+|[^A-Za-z0-9]+$/g, '');
    if (i === 0 || !/^[A-Z][a-zA-Z0-9]+/.test(word)) return;
    if (/[.!?:]$/.test(words[i - 1] ?? '')) return; // first word after a colon or a sentence end
    if (NOT_A_NAME.has(word.toLowerCase()) || IS_DATE_WORD.test(word)) return;
    out.push(word);
  });
  return [...new Set(out)];
}

function appearsIn(token: string, text: string): boolean {
  const t = norm(token);
  const h = norm(text);
  if (!/^\d/.test(t)) return new RegExp(`(^|[^a-z0-9])${escapeRe(t)}([^a-z0-9]|$)`).test(h);
  // Digits scanned, bounded both sides, as composerDraftService.isSupported does: "20" is not cleared by "2026".
  for (let i = h.indexOf(t); i !== -1; i = h.indexOf(t, i + 1)) {
    const before = h[i - 1];
    const after = h[i + t.length];
    const digit = (c: string | undefined) => c !== undefined && c >= '0' && c <= '9';
    if (!digit(before) && !digit(after)) return true;
  }
  return false;
}

/** Wraps each failing token as a visible placeholder, outside any existing placeholder. */
function wrap(body: string, tokens: readonly string[]): string {
  let out = body;
  for (const token of [...tokens].sort((a, b) => b.length - a.length)) {
    out = out.replace(new RegExp(`(?<![\\w\\[])${escapeRe(token)}(?![\\w\\]])`, 'g'), (m: string, offset: number, all: string) => {
      const open = all.lastIndexOf('[', offset);
      return open > all.lastIndexOf(']', offset) ? m : `[check: ${m}]`;
    });
  }
  return out;
}

export function checkSources(body: string, claims: readonly SourceClaim[], source: string): SourceCheck {
  const problems: SourceProblem[] = [];
  for (const sentence of sentencesOf(body)) {
    const tokens = specificsOf(sentence);
    if (tokens.length === 0) continue;
    const claim = claims.find((c) => norm(c.sentence) === norm(sentence) || (c.sentence.trim().length > 12 && norm(sentence).includes(norm(c.sentence))));
    if (!claim || !claim.source_line.trim()) { problems.push({ sentence, tokens, why: 'no_source_line' }); continue; }
    if (!norm(source).includes(norm(claim.source_line))) { problems.push({ sentence, tokens, why: 'line_not_in_source' }); continue; }
    const missing = tokens.filter((t) => !appearsIn(t, claim.source_line));
    if (missing.length) problems.push({ sentence, tokens: missing, why: 'not_in_line' });
  }
  const invented = findInventedSpecifics(body, source)
    .map((label) => label.replace(/^(price|time|date|capacity|figure) /, ''))
    .filter((t) => !problems.some((p) => p.tokens.some((x) => t.includes(x))));
  if (invented.length) problems.push({ sentence: '(whole post)', tokens: invented, why: 'invented_specific' });
  const tokens = problems.flatMap((p) => p.tokens);
  return { ok: problems.length === 0, body: tokens.length ? wrap(body, tokens) : body, problems };
}
