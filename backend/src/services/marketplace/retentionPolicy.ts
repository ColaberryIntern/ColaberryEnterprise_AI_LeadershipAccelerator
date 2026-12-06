/**
 * retentionPolicy - how long marketplace job text may be kept (Marketplace Intake MK1.4, CC-20261206-ab28). Pure.
 *
 * Ali decided 2026-12-06 ("yes, go with the revised plan"): on BOTH the paste path and any future API path we keep
 * only what is ours (job id, link, score, our reasoning, our notes) and delete the job text itself within 24 hours.
 * Why: Upwork API & MCP Terms 8.3 caps cached content at 24 hours; Upwork Terms of Use 3.5 bars copying information
 * found on Upwork without consent. This module is the single source of the rule; contentRetention.ts (the purge)
 * and opportunityRepo.toOpportunity (read-time masking) both use it.
 *
 * The clock starts at content_fetched_at (set when the text arrives, reset when it is pasted again). A row with no
 * content_fetched_at falls back to created_at, so a missing timestamp never keeps text longer.
 */
export const RETENTION_HOURS = 24;
export const RETENTION_MS = RETENTION_HOURS * 60 * 60 * 1000;

/** The columns that hold marketplace text. Everything else on the row is ours and stays. */
export const CONTENT_COLUMNS: ReadonlyArray<string> = [
  'title', 'description', 'raw', 'skills', 'client', 'budget_min', 'budget_max', 'proposals_count', 'posted_at',
];

const SOURCE_LABELS: Readonly<Record<string, string>> = {
  upwork: 'Upwork', freelancer: 'Freelancer', linkedin: 'LinkedIn', manual: 'Manual',
};

/** The title a row carries once its text is gone: "<Source> job <source_job_id>". */
export function purgedTitle(source: string, sourceJobId: string): string {
  return `${SOURCE_LABELS[source] ?? 'Marketplace'} job ${sourceJobId}`;
}

/** SQL for the same title, built only from the constant label map above (no user input reaches it). */
export function purgedTitleSql(sourceCol = 'source', idCol = 'source_job_id'): string {
  const cases = Object.entries(SOURCE_LABELS).map(([k, v]) => `WHEN '${k}' THEN '${v}'`).join(' ');
  return `(CASE ${sourceCol} ${cases} ELSE 'Marketplace' END) || ' job ' || ${idCol}`;
}

export interface RetentionClock {
  content_fetched_at?: Date | string | null;
  content_purged_at?: Date | string | null;
  created_at?: Date | string | null;
}

/** True once the text must no longer be shown: already purged, or RETENTION_HOURS or more since it arrived. */
export function isContentExpired(r: RetentionClock, now: Date = new Date()): boolean {
  if (r.content_purged_at) return true;
  const started = r.content_fetched_at ?? r.created_at;
  if (!started) return true; // no clock at all: treat as expired rather than keep text indefinitely
  const t = new Date(started).getTime();
  if (!Number.isFinite(t)) return true;
  return now.getTime() - t >= RETENTION_MS;
}
