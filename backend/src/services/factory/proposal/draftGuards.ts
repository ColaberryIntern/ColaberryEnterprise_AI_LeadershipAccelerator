/**
 * draftGuards - deterministic rails applied to what the Proposal Studio drafter WRITES and ASKS, after the model and
 * before anything is saved. The prompt already says "never invent a fact"; the City of Orem run (2026-12-22) showed the
 * model ignores it under pressure, so these rails enforce it in code:
 *
 *   1. guardUnsupportedFigures - a dollar amount, an hour count, a duration (N days/weeks/months) or a percentage that
 *      does not appear in the grounding is a guess. It is replaced by a [PLACEHOLDER: ...] (one per kind, so it becomes
 *      ONE need) instead of being saved as a commitment. A figure the grounding states (the RFP's "within 24 hours", a
 *      case study's reported "20%") is kept. A proposed schedule the RFP only offers as an example ("e.g., 4, 6, or 8
 *      weeks") is NOT in the grounding as "6 weeks", so a draft that commits to "6 weeks" is replaced: choosing the
 *      schedule is the bidder's decision, not the model's.
 *   2. stripUnaskedFederalMarkers / isUnaskedFederalAsk - SAM.gov, UEI, CAGE and DUNS are federal registrations. When the
 *      solicitation never names one, a placeholder or question for it is noise on a state or city bid and is dropped.
 *   3. caseStudiesForDoc - case studies are proof points, never references, so the past-performance document gets none;
 *      elsewhere only case studies about the bid's own kind of work are passed.
 *   4. filterGapsToRaise - a question already open on this bid (in any wording that normalizes the same), repeated in
 *      the same batch, answered by the RFP's own submission facts, or an unasked federal identifier is not raised again.
 *
 * Pure and total: no I/O, never throws. Same input, same output.
 * NOT HANDLED: a fabricated sentence with no figure in it ("we have served 3 cities" is caught; "we have served many
 * cities" is not), and a reference the model invents with no case study to copy from. Those remain the fact judge's job.
 */
import { deriveSubject } from './needGrouping';
import type { GroundingCaseStudy } from './proposalGrounding';

export type FigureKind = 'currency' | 'hours' | 'duration' | 'percent';

/** The ask each kind of removed figure becomes. One ask per kind, so several guesses of one kind raise ONE need. */
export const FIGURE_ASK: Record<FigureKind, string> = {
  currency: 'the cost or fee amount, which is not in the approved facts',
  hours: 'the number of hours, which is not in the approved facts',
  duration: 'the proposed duration, which is not in the approved facts',
  percent: 'the percentage figure, which is not in the approved facts',
};

const NUM = String.raw`\d[\d,]*(?:\.\d+)?`;
const MAG = String.raw`(?:\s?(?:k|m|bn|million|thousand|billion)\b)?`;
const RANGE = String.raw`\s*(?:-|–|—|to)\s*`;
const QUAL = String.raw`(?:(?:approximately|approx\.?|about|around|roughly|up to|at least|at most|nearly|over|under)\s+)?`;
const FIGURE_PATTERNS: Array<{ kind: FigureKind; re: RegExp }> = [
  { kind: 'currency', re: new RegExp(String.raw`${QUAL}\$\s?${NUM}${MAG}(?:${RANGE}\$?\s?${NUM}${MAG})?`, 'gi') },
  { kind: 'hours', re: new RegExp(String.raw`${QUAL}\b${NUM}(?:${RANGE}${NUM})?[\s-]?(?:hours?|hrs?)\b`, 'gi') },
  { kind: 'duration', re: new RegExp(String.raw`${QUAL}\b${NUM}(?:${RANGE}${NUM})?[\s-](?:business\s+|working\s+|calendar\s+)?(?:days?|weeks?|months?)\b`, 'gi') },
  { kind: 'percent', re: new RegExp(String.raw`${QUAL}\b${NUM}(?:${RANGE}${NUM})?\s?(?:%|percent\b)`, 'gi') },
];

/** Comparable form: lowercase, no qualifier words, no thousands separators, no parens, single spaces. */
function normalizeFigure(s: string): string {
  return String(s ?? '').toLowerCase()
    .replace(new RegExp(QUAL, 'gi'), '')
    .replace(/(\d),(?=\d{3}\b)/g, '$1')
    .replace(/[()]/g, ' ')
    .replace(/(\d)[\s-]+(?=[a-z%])/g, '$1 ')
    .replace(/\s*(?:-|–|—)\s*/g, '-')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Split HTML into editable text runs and protected runs (tags, existing [PLACEHOLDER]/[RECORD] markers). */
const PROTECTED = /(<[^>]*>|\[(?:PLACEHOLDER|RECORD):[^\]]*\])/gi;

/**
 * Replace every figure the grounding does not state with a [PLACEHOLDER]. `groundingText` is everything the drafter was
 * allowed to know (groundingToPromptText). Returns the guarded HTML and what was replaced, for the log line.
 */
export function guardUnsupportedFigures(html: string, groundingText: string): { html: string; replaced: Array<{ kind: FigureKind; figure: string }> } {
  const source = typeof html === 'string' ? html : '';
  const known = normalizeFigure(groundingText ?? '');
  const replaced: Array<{ kind: FigureKind; figure: string }> = [];
  const parts = source.split(PROTECTED);
  for (let i = 0; i < parts.length; i++) {
    if (i % 2 === 1) continue; // a tag or an existing marker: never edited
    let text = parts[i];
    for (const { kind, re } of FIGURE_PATTERNS) {
      text = text.replace(re, (match) => {
        const core = normalizeFigure(match);
        if (!core || known.includes(core)) return match;
        replaced.push({ kind, figure: match.trim() });
        return `[PLACEHOLDER: ${FIGURE_ASK[kind]}]`;
      });
    }
    parts[i] = text;
  }
  return { html: parts.join(''), replaced };
}

// "SAM" alone is also a first name, so it only counts as the registration in these forms.
const FEDERAL_ID_ASK = /\b(sam\.gov|sam registration|system for award management|uei|unique entity (?:id|identifier)|cage code|d-u-n-s|duns)\b/i;
/** Whether the solicitation itself names a federal registration, in which case asking for it is legitimate. */
export function solicitationNamesFederalIds(solicitationText: string): boolean {
  return FEDERAL_ID_ASK.test(String(solicitationText ?? ''));
}

/** A question for a federal identifier the solicitation never asked for. */
export function isUnaskedFederalAsk(question: string, solicitationText: string): boolean {
  return FEDERAL_ID_ASK.test(String(question ?? '')) && !solicitationNamesFederalIds(solicitationText);
}

/** Remove [PLACEHOLDER] markers for federal identifiers the solicitation never names (with their paragraph if alone). */
export function stripUnaskedFederalMarkers(html: string, solicitationText: string): { html: string; removed: number } {
  const source = typeof html === 'string' ? html : '';
  if (solicitationNamesFederalIds(solicitationText)) return { html: source, removed: 0 };
  let removed = 0;
  const marker = /\[PLACEHOLDER:\s*([^\]]*)\]/gi;
  const isFederal = (inner: string) => FEDERAL_ID_ASK.test(inner);
  let out = source.replace(/<(p|li)\b[^>]*>\s*\[PLACEHOLDER:\s*([^\]]*)\]\s*<\/\1>\s*/gi, (whole, _tag, inner) => {
    if (!isFederal(inner)) return whole;
    removed += 1; return '';
  });
  out = out.replace(marker, (whole, inner) => {
    if (!isFederal(inner)) return whole;
    removed += 1; return '';
  });
  return { html: out, removed };
}

/** Case studies the drafter may cite in this document. Never on past performance; elsewhere only the bid's own subject. */
export function caseStudiesForDoc(docKey: string, caseStudies: GroundingCaseStudy[], bidSubject: string): GroundingCaseStudy[] {
  const list = Array.isArray(caseStudies) ? caseStudies : [];
  if (docKey === 'past_performance') return []; // a case study is not a reference: references come only from the library
  if (!bidSubject || bidSubject === 'general') return []; // nothing to judge relevance against: pass none, never all
  return list.filter((cs) => deriveSubject(`${cs.title ?? ''} ${cs.capability ?? ''} ${cs.industry ?? ''}`) === bidSubject);
}

/** What the guards need to know about the bid: the grounding the drafter saw, and the solicitation's own text. */
export interface DraftGuardContext { groundingText: string; solicitationText: string }

/** Both content rails in order. Returns the kinds replaced (never the figures: a guessed figure may be a fee). */
export function applyDraftGuards(html: string, ctx: DraftGuardContext): { html: string; federalMarkersRemoved: number; figureKindsReplaced: FigureKind[] } {
  const fed = stripUnaskedFederalMarkers(html, ctx?.solicitationText ?? '');
  const fig = guardUnsupportedFigures(fed.html, ctx?.groundingText ?? '');
  return { html: fig.html, federalMarkersRemoved: fed.removed, figureKindsReplaced: Array.from(new Set(fig.replaced.map((r) => r.kind))) };
}

/** Comparable form of a question, so rewordings that differ only in case, punctuation or "the firm's" collapse. */
export function normalizeQuestion(q: string): string {
  return String(q ?? '').toLowerCase()
    .replace(/[’']s\b/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\b(what|is|are|the|a|an|of|for|our|your|firm|firms|company|please|provide|specific|exact|this|that)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const DUE_DATE_ASK = /\b(due date|deadline|date by which|when (?:are|is) (?:responses?|proposals?) due|submission date)\b/i;
const SUBMIT_EMAIL_ASK = /\b(e-?mail(?: address)?)\b.*\b(submi|send|acceptance)|\bsubmi\w*\b.*\be-?mail\b/i;
const HAS_DATE = /\b(?:\d{4}-\d{2}-\d{2}|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.? \d{1,2},? \d{4})\b/i;
const HAS_EMAIL = /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/i;

/** Whether the RFP's own submission facts already answer this question. */
export function answeredBySolicitation(question: string, solicitationFacts: string[]): boolean {
  const facts = (Array.isArray(solicitationFacts) ? solicitationFacts : []).join('\n');
  if (DUE_DATE_ASK.test(question) && HAS_DATE.test(facts)) return true;
  if (SUBMIT_EMAIL_ASK.test(question) && HAS_EMAIL.test(facts)) return true;
  return false;
}

export interface GapFilterContext { existingOpen: string[]; solicitationText: string; solicitationFacts: string[] }

/** The gaps worth raising: not already open, not repeated in the batch, not answered by the RFP, not an unasked federal ID. */
export function filterGapsToRaise<T extends { question: string }>(gaps: T[], ctx: GapFilterContext): T[] {
  const seen = new Set((Array.isArray(ctx?.existingOpen) ? ctx.existingOpen : []).map(normalizeQuestion).filter(Boolean));
  const out: T[] = [];
  for (const g of Array.isArray(gaps) ? gaps : []) {
    const q = String(g?.question ?? '').trim();
    const key = normalizeQuestion(q);
    if (!key || seen.has(key)) continue;
    if (isUnaskedFederalAsk(q, ctx?.solicitationText ?? '')) continue;
    if (answeredBySolicitation(q, ctx?.solicitationFacts ?? [])) continue;
    seen.add(key);
    out.push(g);
  }
  return out;
}
