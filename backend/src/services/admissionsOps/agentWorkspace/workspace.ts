/**
 * The Ask AURA workspace (AO9.2, kit demo/Agent.html), built from the audit log only: what the agent did is what the
 * log says it did. PURE except buildWorkspace's one read.
 *
 *   library        requests by area; each names the declared action that answers it (available or not) and its screen
 *   trail          the last run: the agent's most recent rows for this person, oldest first, a run ending where the
 *                  gap between two rows exceeds 30 minutes
 *   investigation  the blueprint's ten steps (match identity ... deliver), each marked from the systems the run's reads
 *                  actually touched (sources_read): checked, or not checked; reconcile needs two systems; deliver needs a
 *                  completed read. Nothing is inferred beyond the rows.
 *   today          what the agent did today (Central), by action, with the first time and the count
 *   levels         the five permission levels, as the policy enforces them
 */
import AdmissionsOpsAgentLog from '../../../models/AdmissionsOpsAgentLog';
import { centralDay } from '../alerts/alertEngine';
import { ACTIONS } from '../agentManifest';

export interface LogLike { created_at: Date | string; actor_kind: string; on_behalf_of: string; mode: string; intent_type: string; screen: string | null; action: string | null;
  outcome: string; reason: string | null; sources_read: Array<{ system: string; ref: string }> }

export const LIBRARY: Array<{ area: string; requests: Array<{ text: string; action: string }> }> = [
  { area: 'Admissions', requests: [{ text: 'Who is due a follow-up, oldest contact first', action: 'admissions.listFollowUps' }, { text: 'Find a student by name or email', action: 'students.search' }] },
  { area: 'Academic', requests: [{ text: 'Summarize a student across every system', action: 'student360.summarize' }, { text: 'Show a student history from one system', action: 'student360.showHistory' }] },
  { area: 'Financial', requests: [{ text: 'List failed recurring payments with the next step', action: 'payments.listFailures' }, { text: 'Check payment, enrollment and activation for a student', action: 'support.checkRecords' }] },
  { area: 'Communications', requests: [{ text: 'Draft a reply on a thread (waits in Approvals)', action: 'communications.draftMessage' }] },
  { area: 'Compliance', requests: [{ text: 'What does policy say about this', action: 'knowledge.searchPolicies' }] },
  { area: 'Reporting', requests: [{ text: 'Explain an item on Today', action: 'today.explainItem' }, { text: 'Build this week report', action: 'weeklyReport.build' }] },
];

export function library() {
  return LIBRARY.map((a) => ({ area: a.area, requests: a.requests.map((r) => {
    const def = ACTIONS.get(r.action);
    return { text: r.text, action: r.action, screen: r.action.split('.')[0], level: def?.level ?? null, available: Boolean(def?.available) };
  }) }));
}

const GAP_MS = 30 * 60_000;
const ms = (d: Date | string) => new Date(d).getTime();

/** The last run: newest agent rows back to the first gap over 30 minutes, then oldest first (at most 30). */
export function lastRun(rows: LogLike[]): LogLike[] {
  const agent = rows.filter((r) => r.actor_kind === 'agent').sort((a, b) => ms(b.created_at) - ms(a.created_at));
  const out: LogLike[] = [];
  for (const r of agent) {
    if (out.length && ms(out[out.length - 1].created_at) - ms(r.created_at) > GAP_MS) break;
    out.push(r);
    if (out.length === 30) break;
  }
  return out.reverse();
}

export function trail(run: LogLike[]) {
  return run.map((r, i) => ({ n: i + 1, at: new Date(r.created_at).toISOString(), screen: r.screen, action: r.action, label: (r.action && ACTIONS.get(r.action)?.label) || r.intent_type,
    intent: r.intent_type, outcome: r.outcome, reason: r.reason, mode: r.mode, records: r.sources_read?.length ?? 0 }));
}

export const STEPS: Array<{ n: number; label: string; systems: string[] }> = [
  { n: 1, label: 'Match identity', systems: ['identity', 'app_colaberry', 'ghl'] },
  { n: 2, label: 'Contract', systems: ['tfc'] },
  { n: 3, label: 'Academics', systems: ['app_colaberry', 'retool'] },
  { n: 4, label: 'Placement', systems: ['placement'] },
  { n: 5, label: 'Direct payments', systems: ['paysimple'] },
  { n: 6, label: 'Correspondence', systems: ['gmail', 'ghl', 'lead'] },
  { n: 7, label: 'Support', systems: ['zendesk'] },
  { n: 8, label: 'Audit notes', systems: ['sheets', 'knowledge'] },
  { n: 9, label: 'Reconcile', systems: [] },
  { n: 10, label: 'Deliver', systems: [] },
];

/** Only the real systems the steps name count; the made-up sources (sample, today, thread, ticket) never do. */
const REAL_SYSTEMS = new Set(STEPS.flatMap((s) => s.systems));

/** The ten steps from what the run actually read. Reconcile says only that two or more real systems were read. */
export function investigation(run: LogLike[]) {
  const reads = run.filter((r) => r.intent_type === 'invoke' && r.outcome === 'done');
  const touched = new Set(reads.flatMap((r) => (r.sources_read ?? []).map((s) => s.system)).filter((s) => REAL_SYSTEMS.has(s)));
  return STEPS.map((s) => {
    if (s.n === 9) return { n: 9, label: s.label, state: touched.size >= 2 ? 'checked' as const : 'not_checked' as const, systems: touched.size >= 2 ? [...touched].sort() : [], note: touched.size >= 2 ? `Records from ${touched.size} systems were read` : 'Needs records from two systems' };
    if (s.n === 10) return { n: 10, label: s.label, state: reads.length ? 'checked' as const : 'not_checked' as const, systems: [], note: reads.length ? `${reads.length} read${reads.length === 1 ? '' : 's'} answered` : 'Nothing answered yet' };
    const hit = s.systems.filter((x) => touched.has(x));
    return { n: s.n, label: s.label, state: hit.length ? 'checked' as const : 'not_checked' as const, systems: hit, note: hit.length ? null : `Not read in this run (${s.systems.join(', ')})` };
  });
}

/** What the agent did today (Central): by action, first time and count, for what landed (done or waiting in Approvals). */
export function doneToday(rows: LogLike[], today: string) {
  const map = new Map<string, { action: string; label: string; first_at: string; n: number; outcome: string }>();
  for (const r of [...rows].sort((a, b) => ms(a.created_at) - ms(b.created_at))) {
    if (r.actor_kind !== 'agent' || centralDay(new Date(r.created_at)) !== today || !['done', 'sent_to_approval'].includes(r.outcome) || !r.action) continue;
    const k = `${r.action}|${r.outcome}`;
    const cur = map.get(k);
    if (cur) cur.n += 1;
    else map.set(k, { action: r.action, label: ACTIONS.get(r.action)?.label ?? r.action, first_at: new Date(r.created_at).toISOString(), n: 1, outcome: r.outcome });
  }
  return [...map.values()];
}

export const LEVELS = [
  { level: 1, name: 'Retrieve on its own', what: 'Records, history, payments, progress' },
  { level: 2, name: 'Analyze on its own', what: 'Summaries, comparisons, discrepancies' },
  { level: 3, name: 'Prepare for your approval', what: 'Drafts, notes, reports: they wait in Approvals' },
  { level: 4, name: 'Routine work you have authorized', what: 'None authorized yet: each is prepared like a level 3' },
  { level: 5, name: 'Always wait for a person', what: 'Refunds, recalls, payment changes, suspensions, forgiveness, anything to more than one person' },
];

export function assembleWorkspace(rows: LogLike[], now: Date) {
  const run = lastRun(rows);
  return { library: library(), trail: trail(run), investigation: investigation(run), today: doneToday(rows, centralDay(now)), levels: LEVELS,
    run_started: run[0] ? new Date(run[0].created_at).toISOString() : null };
}
export type WorkspacePayload = ReturnType<typeof assembleWorkspace>;

export async function buildWorkspace(person: string, now: Date = new Date()): Promise<WorkspacePayload> {
  const rows = await AdmissionsOpsAgentLog.findAll({ where: { on_behalf_of: person, actor_kind: 'agent' }, order: [['created_at', 'DESC']], limit: 300 });
  return assembleWorkspace(rows.map((r) => ({ created_at: r.created_at, actor_kind: r.actor_kind, on_behalf_of: r.on_behalf_of, mode: r.mode, intent_type: r.intent_type,
    screen: r.screen, action: r.action, outcome: r.outcome, reason: r.reason, sources_read: Array.isArray(r.sources_read) ? r.sources_read : [] })), now);
}
