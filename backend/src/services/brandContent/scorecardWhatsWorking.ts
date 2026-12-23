import { randomUUID } from 'crypto';
import { postKindLabel } from './postKinds';
import type { Count } from './results';
import { evaluate, MIN_WINDOW_POSTS, type EvalRows, type Group } from './whatsWorking';

/**
 * WHAT WORKED in the Monday scorecard (Release 5, W5). Pure: the same E(W) the BrandWhatsWorking job reads (W = the
 * scorecard's week_start), turned into at most three plain lines, and stored with the scorecard like every other figure.
 *
 *   - Groups that beat the brand first, then groups that trail it, each by how far its median is from the brand's.
 *   - Kind of post, pillar and format only: (pillar, source) orders the planner and is never a sentence.
 *   - Too few posts says so with the real count. evaluate failing shows "Not available this week.", logs
 *     brand_whats_working_evaluate_failed with its error_class, and the email still goes.
 *   - The grid changes waiting for Ali are counted, never described here: he decides them on Results.
 */
export const WHAT_WORKED_MAX = 3;

export interface WhatWorkedLine { dimension: Group['dimension']; value: string; verdict: 'beats' | 'trails'; median: number; posts: Count }
export type WhatsWorkingCard =
  | { available: true; week: string; window: Count; brand_median: number; lines: WhatWorkedLine[]; pending: Count }
  | { available: false; week: string; pending: Count; error_class: string };

/** The stable class of an evaluate failure: the error's own name, or EvaluationError for a bare Error. */
export const evaluateErrorClass = (err: unknown): string => {
  const name = (err as Error)?.name;
  return name && name !== 'Error' ? name : 'EvaluationError';
};

/** One structured error line for an evaluate failure, so a fallback is never silent (CLAUDE.md Observability). */
export function logEvaluateFailure(where: 'scorecard' | 'results', week: string, err: unknown): string {
  const errorClass = evaluateErrorClass(err);
  console.error(JSON.stringify({
    timestamp: new Date().toISOString(), level: 'error', service: 'brand_content', event: 'brand_whats_working_evaluate_failed',
    correlation_id: randomUUID(), outcome: 'failure', error_class: errorClass,
    context: { where, week, message: String((err as Error)?.message ?? '').slice(0, 200) },
  }));
  return errorClass;
}

export function whatsWorkingCard(rows: EvalRows, week: string, pending: Count): WhatsWorkingCard {
  let e;
  try { e = evaluate(rows, week); } catch (err) {
    return { available: false, week, pending, error_class: logEvaluateFailure('scorecard', week, err) };
  }
  const brand = e.brand_median;
  const gap = (g: Group) => Math.abs(g.median - brand);
  const shown = e.groups.filter((g) => g.dimension !== 'pillar_source' && (g.verdict === 'beats' || g.verdict === 'trails'))
    .sort((a, b) => Number(a.verdict === 'trails') - Number(b.verdict === 'trails') || gap(b) - gap(a) || a.dimension.localeCompare(b.dimension) || a.value.localeCompare(b.value))
    .slice(0, WHAT_WORKED_MAX)
    .map((g): WhatWorkedLine => ({ dimension: g.dimension, value: g.value, verdict: g.verdict as 'beats' | 'trails', median: g.median, posts: g.posts }));
  return { available: true, week, window: e.window, brand_median: brand, lines: shown, pending };
}

const words = (s: string): string => s.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());
const num = (n: number): string => (Number.isInteger(n) ? String(n) : n.toFixed(1));
const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;

/** "Role Shift posts", "The Proof offer pillar", "Document posts" (a format). */
export function groupName(l: Pick<WhatWorkedLine, 'dimension' | 'value'>): string {
  if (l.dimension === 'post_kind') return `${postKindLabel(l.value) ?? words(l.value)} posts`;
  if (l.dimension === 'pillar') return `The ${words(l.value)} pillar`;
  return `${words(l.value)} posts (format)`;
}

export const tooFewLine = (n: number): string => `Too few posts to tell yet: ${n} in the last 8 weeks; patterns start at ${MIN_WINDOW_POSTS}.`;
export const waitingLine = (n: number): string => `Waiting for you: ${plural(n, 'grid change')}, on Results.`;
export const NOT_AVAILABLE = 'Not available this week.';

export function whatWorkedLines(c: WhatsWorkingCard): string[] {
  const out: string[] = [];
  if (!c.available) out.push(NOT_AVAILABLE);
  else if (c.window.n < MIN_WINDOW_POSTS) out.push(tooFewLine(c.window.n));
  else if (c.brand_median <= 0) out.push('No post has scored yet in the last 8 weeks, so there is nothing to compare.');
  else if (c.lines.length === 0) out.push('No kind of post, pillar or format stands out from the rest yet.');
  else for (const l of c.lines) out.push(`${groupName(l)}: median score ${num(l.median)} vs brand median ${num(c.brand_median)}, ${plural(l.posts.n, 'post')}.`);
  if (c.pending.n > 0) out.push(waitingLine(c.pending.n));
  return out;
}
