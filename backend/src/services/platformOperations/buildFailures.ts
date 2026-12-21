/**
 * Turn raw failure rows into the Failures tab's list. Pure: no database, no clock.
 *
 * Every judgement about what a row SAYS lives here so it is tested without a database
 * (`__tests__/buildFailures.test.ts`). `failuresService.ts` only reads.
 */
import {
  ERROR_TEXT_MAX, FailureItem, FailureSource, FailuresPage, STACK_MAX,
} from './failuresTypes';

/** A failed agent run, as read from ai_agent_activity_logs joined to ai_agents. */
export interface AgentRunRow {
  id: string;
  agent_name: string | null;
  action: string | null;
  reason: string | null;
  details: unknown;
  stack_trace: string | null;
  trace_id: string | null;
  created_at: Date;
}

export interface DeadLetterRow {
  id: string;
  job_name: string;
  label: string | null;
  error_message: string;
  error_class: string;
  error_stack: string | null;
  consecutive_failures: number;
  resolved: boolean;
  created_at: Date;
}

export interface CampaignErrorRow {
  id: string;
  component: string;
  campaign_name: string | null;
  severity: string | null;
  error_message: string;
  stack_trace: string | null;
  resolved: boolean;
  created_at: Date;
}

export interface FailureReadings {
  now: Date;
  days: number;
  source: FailureSource | 'all';
  limit: number;
  counts: Record<FailureSource, number>;
  agentRuns: AgentRunRow[];
  deadLetters: DeadLetterRow[];
  campaignErrors: CampaignErrorRow[];
}

function clip(text: string, max: number): { text: string; truncated: boolean } {
  return text.length > max ? { text: text.slice(0, max), truncated: true } : { text, truncated: false };
}

function stringField(obj: Record<string, unknown>, key: string): string | null {
  const v = obj[key];
  return typeof v === 'string' && v.trim() ? v.trim() : null;
}

/**
 * `details.errors`, the list the orchestrator writes for an agent that RETURNS its errors
 * (aiOrchestrator.ts, `details: { errors: result.errors }`). Entries are strings or objects
 * with a `message`/`error`; each becomes one line. Most failed runs carry their cause only
 * here, so missing it left the bulk of the list reading "no error text" in production.
 */
export function errorsListText(details: Record<string, unknown>): string | null {
  const list = details.errors;
  if (!Array.isArray(list)) return null;
  const lines = list
    .map((e) => {
      if (typeof e === 'string') return e.trim();
      if (e && typeof e === 'object') {
        const o = e as Record<string, unknown>;
        return stringField(o, 'message') ?? stringField(o, 'error') ?? JSON.stringify(o);
      }
      return e === null || e === undefined ? '' : String(e);
    })
    .filter(Boolean);
  return lines.length ? lines.join('\n') : null;
}

/**
 * The error text of a failed agent run.
 *
 * Agents record the failure in different places: some in `reason`, many in `details.error`
 * or `details.message`, orchestrated agents in the `details.errors` list, a few only in the
 * stack. The first non-empty one wins. A run that recorded none falls back to its action
 * name (the orchestrator writes `scan_failed_with_errors: N error(s)` there), and only then
 * says in words that it recorded nothing, because a blank reads as "no error" to someone
 * labelling causes.
 */
export function agentRunErrorText(row: Pick<AgentRunRow, 'reason' | 'details' | 'stack_trace'> & { action?: string | null }): string {
  const details = row.details && typeof row.details === 'object' && !Array.isArray(row.details)
    ? row.details as Record<string, unknown>
    : {};
  const nested = details.error && typeof details.error === 'object' && !Array.isArray(details.error)
    ? details.error as Record<string, unknown>
    : {};
  const candidates = [
    row.reason?.trim() || null,
    stringField(details, 'error'),
    stringField(nested, 'message'),
    stringField(details, 'error_message'),
    stringField(details, 'message'),
    errorsListText(details),
    row.stack_trace?.split('\n')[0]?.trim() || null,
  ];
  const found = candidates.find((c): c is string => Boolean(c));
  if (found) return found;
  const action = row.action?.trim();
  return action
    ? `(no error text recorded; the run logged its action as "${action}")`
    : '(the run recorded no error text)';
}

/** `error_class` for an agent run, when the details carry one. */
export function agentRunErrorClass(details: unknown): string | null {
  if (!details || typeof details !== 'object' || Array.isArray(details)) return null;
  const d = details as Record<string, unknown>;
  return stringField(d, 'error_class') ?? stringField(d, 'errorClass');
}

export function fromAgentRun(r: AgentRunRow): FailureItem {
  const err = clip(agentRunErrorText(r), ERROR_TEXT_MAX);
  return {
    source: 'agent_run',
    id: r.id,
    job: r.agent_name ?? '(agent no longer in the registry)',
    at: r.created_at.toISOString(),
    error_text: err.text,
    error_text_truncated: err.truncated,
    error_class: agentRunErrorClass(r.details),
    run_ref: r.trace_id ?? r.id,
    detail: r.action ? `action: ${r.action}` : null,
    stack_trace: r.stack_trace ? clip(r.stack_trace, STACK_MAX).text : null,
    resolved: null,
  };
}

export function fromDeadLetter(r: DeadLetterRow): FailureItem {
  const err = clip(r.error_message || '(no error message recorded)', ERROR_TEXT_MAX);
  const parts = [r.label, `${r.consecutive_failures} consecutive failures`].filter(Boolean);
  return {
    source: 'dead_letter',
    id: r.id,
    job: r.job_name,
    at: r.created_at.toISOString(),
    error_text: err.text,
    error_text_truncated: err.truncated,
    error_class: r.error_class || null,
    run_ref: r.id,
    detail: parts.join(' · '),
    stack_trace: r.error_stack ? clip(r.error_stack, STACK_MAX).text : null,
    resolved: r.resolved,
  };
}

export function fromCampaignError(r: CampaignErrorRow): FailureItem {
  const err = clip(r.error_message || '(no error message recorded)', ERROR_TEXT_MAX);
  const parts = [r.campaign_name ? `campaign: ${r.campaign_name}` : null, r.severity ? `severity: ${r.severity}` : null]
    .filter(Boolean);
  return {
    source: 'campaign_error',
    id: r.id,
    job: r.component,
    at: r.created_at.toISOString(),
    error_text: err.text,
    error_text_truncated: err.truncated,
    error_class: null,
    run_ref: r.id,
    detail: parts.length ? parts.join(' · ') : null,
    stack_trace: r.stack_trace ? clip(r.stack_trace, STACK_MAX).text : null,
    resolved: r.resolved,
  };
}

/** Merge the three sources newest first, ties broken by source then id so order is stable. */
export function buildFailures(r: FailureReadings): FailuresPage {
  const items = [
    ...r.agentRuns.map(fromAgentRun),
    ...r.deadLetters.map(fromDeadLetter),
    ...r.campaignErrors.map(fromCampaignError),
  ]
    .filter((i) => r.source === 'all' || i.source === r.source)
    .sort((a, b) => (b.at.localeCompare(a.at)) || a.source.localeCompare(b.source) || a.id.localeCompare(b.id))
    .slice(0, r.limit);

  return {
    generated_at: r.now.toISOString(),
    days: r.days,
    source: r.source,
    limit: r.limit,
    counts: r.counts,
    items,
  };
}
