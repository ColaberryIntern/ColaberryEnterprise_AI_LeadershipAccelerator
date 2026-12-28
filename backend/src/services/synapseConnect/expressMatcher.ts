import { DEFAULT_HOURLY_RATE, generalLibrary, industryById, listIndustries, type LibraryEntry, type Opportunity } from './expressLibrary';
import type { ExpressResult } from './expressContract';
import { computeReturn } from './returnModel';

/**
 * The deterministic Synapse Express matcher (SC3.2), ported from the kit's reference page (profile() and rank() in
 * docs/synapse-connect/reference/business-card-experience.html). Pure: no I/O, no clock, no randomness, so it is the
 * always-available answer the analyzer falls back to (SC3.4) and the same input always gives the same screen.
 *
 * matchAnswer: industry = the industry whose keywords appear most often (ties go to library order, as the reference's
 * strict ">" does); none means the general library and no industry claim. Problems = the matched entry's opportunities
 * whose keywords appear, in the order the visitor raised them, each with the clause they said it in. Keyword-only
 * matching cannot recognize a problem outside the library, so custom_problem is always null here; it arrives from the
 * analyzer or from "I have a different problem".
 *
 * rankOpportunities (kit 06_EXPERIENCE_SPEC.md "Ranking rule"): a custom problem first, then the raised opportunities in
 * the order raised, then the entry's remaining opportunities by default annual return; exactly three. Assumption
 * (logged): a raised key from another industry is not shown, so the three cards always belong to one industry.
 */

/** Answers longer than this are matched on their first part only: enough for any spoken or typed answer. */
export const MAX_ANSWER_CHARS = 2000;
export const PICKS = 3;

const SIZE = /(\d[\d,]*)\s*\+?\s*(?:full[- ]time\s+)?(employees|people|staff|agents|trucks|locations|person)/i;
const PLACE = /\bin ([A-Z][a-zA-Z]+(?: [A-Z][a-zA-Z]+)?)/;
/** The contract's limit for size and place; a longer match is not a real size or place, so it is dropped. */
export const MAX_FACT_CHARS = 80;
const fact = (value: string | undefined): string | null => (value && value.length <= MAX_FACT_CHARS ? value : null);

/** Default annual staff-time value of an opportunity at the library's starting numbers (ranking only, never shown). */
export function defaultAnnual(o: Opportunity, rate: number = DEFAULT_HOURLY_RATE): number {
  return computeReturn({ perWeek: o.perWeek, minutesEach: o.minutesEach, hourlyRate: rate, recovery: o.recovery }).recovered;
}

function firstAt(lower: string, keywords: readonly string[]): number {
  const hits = keywords.map((k) => lower.indexOf(k.toLowerCase())).filter((p) => p >= 0);
  return hits.length ? Math.min(...hits) : -1;
}

/** The clause around position `at`: from the last sentence break before it to the next one, trimmed to 300. */
function clauseAt(text: string, at: number): string {
  const before = Math.max(text.lastIndexOf('.', at - 1), text.lastIndexOf('!', at - 1), text.lastIndexOf('?', at - 1));
  const tail = text.slice(at).search(/[.!?]/);
  const end = tail < 0 ? text.length : at + tail;
  return text.slice(before + 1, end).trim().slice(0, 300);
}

function matchIndustry(lower: string): LibraryEntry {
  let best: LibraryEntry | undefined;
  let score = 0;
  for (const industry of listIndustries()) {
    const s = industry.keywords.filter((k) => lower.includes(k.toLowerCase())).length;
    if (s > score) { score = s; best = industry; }
  }
  return best ?? generalLibrary();
}

export function matchAnswer(answer: string): ExpressResult {
  const text = (answer || '').replace(/\s+/g, ' ').trim().slice(0, MAX_ANSWER_CHARS);
  const lower = text.toLowerCase();
  const entry = matchIndustry(lower);
  const size = fact(text.match(SIZE)?.[0].replace(/person/i, 'people'));
  const place = fact(text.match(PLACE)?.[1]);
  const problems = entry.opportunities
    .map((o) => ({ o, at: firstAt(lower, o.keywords) }))
    .filter((x) => x.at >= 0)
    .sort((a, b) => (a.at - b.at) || (defaultAnnual(b.o) - defaultAnnual(a.o)))
    .map((x) => ({ opportunity_key: x.o.key, quote: clauseAt(text, x.at) || text.slice(0, 300) }));
  return { industry_id: entry.id, size, place, problems, custom_problem: null };
}

type Pick =
  | { kind: 'custom'; text: string }
  | { kind: 'library'; raised: boolean; quote: string | null; opportunity: Opportunity };
export type RankedPick = Pick & { rank: number };

export function rankOpportunities(result: ExpressResult): RankedPick[] {
  const entry: LibraryEntry = industryById(result.industry_id) ?? generalLibrary();
  const picks: Pick[] = [];
  if (result.custom_problem) picks.push({ kind: 'custom', text: result.custom_problem });
  const used = new Set<string>();
  for (const p of result.problems) {
    const o = entry.opportunities.find((x) => x.key === p.opportunity_key);
    if (!o || used.has(o.key)) continue;
    used.add(o.key);
    picks.push({ kind: 'library', raised: true, quote: p.quote, opportunity: o });
  }
  const rest = entry.opportunities.filter((o) => !used.has(o.key)).sort((a, b) => defaultAnnual(b) - defaultAnnual(a));
  for (const o of rest) picks.push({ kind: 'library', raised: false, quote: null, opportunity: o });
  return picks.slice(0, PICKS).map((p, i): RankedPick => ({ ...p, rank: i + 1 }));
}
