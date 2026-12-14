/**
 * The contract for the Failures tab of /admin/system/operations.
 *
 * The frontend restates these in `frontend/src/services/platformOperationsApi.ts`; keep the
 * two together, as with `fleetTypes.ts`.
 *
 * The tab answers "what broke?" by reading three records this schema already keeps. They are
 * merged into one list because a person labelling failures by hand reads one failure at a
 * time and should not have to know which table it came from to read it:
 *
 *   agent_run       a row in `ai_agent_activity_logs` with result = 'failed'
 *   dead_letter     a row in `dead_letter_jobs` (a job that exhausted its retries)
 *   campaign_error  a row in `campaign_errors` (what the Intelligence page's Errors tab lists)
 */

export const FAILURE_SOURCES = ['agent_run', 'dead_letter', 'campaign_error'] as const;
export type FailureSource = typeof FAILURE_SOURCES[number];

/** One failure, already readable. Nothing on the page re-derives these fields. */
export interface FailureItem {
  source: FailureSource;
  /** Primary key of the source row. Stable, so a hand label can cite it. */
  id: string;
  /** The job, agent or component that failed. */
  job: string;
  /** ISO-8601 time the failure was recorded. */
  at: string;
  /** The error text, whole up to ERROR_TEXT_MAX characters. */
  error_text: string;
  /** True when error_text was cut at ERROR_TEXT_MAX. Said, never hidden. */
  error_text_truncated: boolean;
  error_class: string | null;
  /**
   * The run this failure belongs to: the activity log's trace_id for an agent run, the
   * source row id otherwise. This is the reference a label points back to.
   */
  run_ref: string | null;
  /** One line of supporting fact: campaign, severity, consecutive failures, action. */
  detail: string | null;
  stack_trace: string | null;
  /** null where the source has no notion of resolved (agent runs). */
  resolved: boolean | null;
}

export interface FailuresPage {
  generated_at: string;
  days: number;
  source: FailureSource | 'all';
  limit: number;
  /** How many failures each source holds in the window, before `limit` is applied. */
  counts: Record<FailureSource, number>;
  /** Newest first, at most `limit`. */
  items: FailureItem[];
}

/** Longest error text the page carries per failure. Long enough for any real message. */
export const ERROR_TEXT_MAX = 4000;
/** Longest stack trace carried. A stack past this is noise for a hand label. */
export const STACK_MAX = 6000;
