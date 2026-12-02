/**
 * Requester-first matching for Zendesk (AO10.3c). Otherwise, identity matching (AO3.3) runs one STUDENT at a time, only
 * when someone presses "Find in other systems" on that student's page (opening the page does not match). Support starts
 * from a ticket's requester, so none had been matched (production, 2026-11-30: 0 of 17). After each Support read, this looks up each unlinked requester's email in the
 * platform and, when it finds EXACTLY ONE enrollment, runs the normal resolveIdentity for that student. Every link
 * still comes from resolveIdentity's own rules (exact email, the matcher, the review queue); nothing here writes a link.
 *
 *   Runs in the background: the Support screen never waits for it; links appear on the next read.
 *   One run at a time (single flight); at most MAX_PER_RUN requesters per run; an email is retried at most every
 *   RETRY_MS after an answer, while a failed attempt is retried on the next read (in memory, so a restart retries once; resolveIdentity is idempotent, so that is harmless).
 *   No enrollment, or more than one, is skipped and counted (several enrollments is a person's call, not a guess).
 *   A failure for one requester is logged by class and the run continues; the run never throws.
 * Not handled: two backend processes each running a matcher (production runs one; the worst case is a repeated
 * idempotent resolve). Emails are never logged.
 */
import type { SourcePersonRef } from '../sources/sourceTypes';

export interface Requester { requester_id: string; email: string | null }
export interface MatchDeps {
  platformByEmail(email: string): Promise<SourcePersonRef[]>;
  resolve(enterpriseRef: string): Promise<unknown>;
}
export interface MatchSummary { checked: number; resolved: number; no_student: number; several: number; failed: number }

export const MAX_PER_RUN = 10;
export const RETRY_MS = 6 * 3_600_000;

const errorClass = (err: unknown) => (err as { error_class?: string })?.error_class ?? 'UnexpectedError';

export function makeRequesterMatcher(deps: MatchDeps, now: () => number = Date.now) {
  const tried = new Map<string, number>();
  let running: Promise<MatchSummary> | null = null;

  async function run(requesters: Requester[]): Promise<MatchSummary> {
    const started = now();
    const sum: MatchSummary = { checked: 0, resolved: 0, no_student: 0, several: 0, failed: 0 };
    const emails = [...new Set(requesters.map((r) => r.email?.trim().toLowerCase() ?? '').filter((e) => e.includes('@')))];
    for (const email of emails) {
      if (sum.checked >= MAX_PER_RUN) break;
      const last = tried.get(email);
      if (last !== undefined && started - last < RETRY_MS) continue;
      tried.set(email, started);
      sum.checked++;
      try {
        const found = await deps.platformByEmail(email);
        if (found.length === 0) { sum.no_student++; continue; }
        if (found.length > 1) { sum.several++; continue; }
        await deps.resolve(found[0].system_id);
        sum.resolved++;
      } catch (err) {
        sum.failed++;
        tried.delete(email); // a failure is not an answer: the next read tries again
        console.warn(JSON.stringify({ timestamp: new Date().toISOString(), level: 'warn', service: 'backend', event: 'admissions_ops_zendesk_requester_match_failed', outcome: 'failure', error_class: errorClass(err) }));
      }
    }
    if (sum.checked) {
      console.info(JSON.stringify({ timestamp: new Date().toISOString(), level: 'info', service: 'backend', event: 'admissions_ops_zendesk_requester_match',
        outcome: sum.failed ? 'partial' : 'success', duration_ms: now() - started, context: sum }));
    }
    return sum;
  }

  /** Start a run unless one is going; returns that run. Never rejects. */
  return function matchRequesters(requesters: Requester[]): Promise<MatchSummary> {
    if (!running) running = run(requesters).finally(() => { running = null; });
    return running;
  };
}
