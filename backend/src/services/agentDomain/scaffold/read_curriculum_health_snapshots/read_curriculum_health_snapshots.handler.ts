/**
 * read_curriculum_health_snapshots: the first tool built for an Agent Factory domain agent
 * (CC-20261203-q7dn, from the approved request af260168-998b-477f-b46d-702abcc616e4).
 *
 * WHAT IT IS FOR
 * Lets Ellis (PlatformDomainAgent) answer "is the curriculum content healthy, and is the scan
 * still running?". The tool does the mechanical part: the latest row, its age against the
 * 5 minute schedule, status changes and gaps. A person keeps the judgment.
 *
 * IT READS `orchestration_health`, the table OrchestrationHealthAgent writes every 5 minutes and
 * the Curriculum Health tab reads (/api/admin/orchestration/health-snapshots/latest).
 *
 * IT DOES NOT WRITE. Keep it that way: a read tool that starts writing is a different grant.
 *
 * THE BAR IT WAS APPROVED AGAINST
 * "10 of 10 answers match the Health tab, and a scan older than 10 minutes is reported stale
 * every time." So `latest` is exactly the newest row (the same row the tab's /latest route
 * returns), and `overdue` is `age > 10 minutes`, with no rounding in the comparison.
 *
 * FAILURE MODES
 * - Table empty: `{ status: 'no_data' }`, never an invented healthy answer.
 * - Database unreachable or the query throws: an error payload the model can read
 *   (`{ error, message }`), logged with its error class. Never throws to the caller, so the agent
 *   says it could not read the scan instead of guessing. No retry: one read per call, and the
 *   caller can ask again; the scan itself is not affected.
 * - Bad `limit` (not an integer, out of range): clamped to 1..100, default 20, and the answer
 *   says so in `note`.
 * - Not handled here: whether the caller may run it. That is the grant (tools_granted) and the
 *   caller's own gate, exactly as for Reese and Dara.
 */
import OrchestrationHealth from '../../../../models/OrchestrationHealth';
import { withToolRecording } from '../../../agents/tools/toolInvocationRecorder';
import { DEFAULT_LIMIT, MAX_LIMIT, TOOL_NAME } from './read_curriculum_health_snapshots.schema';

export const AGENT_NAME = 'PlatformDomainAgent';
/** OrchestrationHealthAgent's schedule (aiOpsScheduler), and the request's stale threshold. */
export const SCHEDULE_MINUTES = 5;
export const STALE_AFTER_MINUTES = 10;
const FINDINGS_CAP = 20;
const GAPS_CAP = 5;

export interface Finding { severity: string; category: string; message: string; count?: number }
export interface SnapshotRow {
  scan_timestamp: Date | string;
  health_score: number;
  status: string;
  component_scores?: Record<string, number> | null;
  findings?: Finding[] | null;
}

export interface ReadCurriculumHealthSnapshotsArgs { limit?: unknown }

export interface ReadCurriculumHealthSnapshotsResult {
  status: 'ok';
  checked_at: string;
  latest: {
    scanned_at: string;
    health_score: number;
    status: string;
    component_scores: Record<string, number>;
    findings: Finding[];
    findings_total: number;
  };
  freshness: {
    age_minutes: number;
    schedule_minutes: number;
    stale_after_minutes: number;
    overdue: boolean;
  };
  last_status_change: { at: string; from: string; to: string } | null;
  last_status_change_note: string | null;
  gaps: Array<{ after: string; before: string; minutes: number }>;
  recent: Array<{ scanned_at: string; health_score: number; status: string; findings_count: number }>;
  scans_examined: number;
  note: string | null;
  judgment: string;
}

export type ReadCurriculumHealthSnapshotsOutput =
  | ReadCurriculumHealthSnapshotsResult
  | { status: 'no_data'; checked_at: string; note: string }
  | { error: string; message: string };

const iso = (d: Date | string): string => new Date(d).toISOString();
const minutesBetween = (later: Date | string, earlier: Date | string): number =>
  (new Date(later).getTime() - new Date(earlier).getTime()) / 60000;
const round1 = (n: number): number => Math.round(n * 10) / 10;

/** Pure. A usable limit and, when the asked one was not, why. */
export function resolveLimit(raw: unknown): { limit: number; note: string | null } {
  if (raw === undefined || raw === null || raw === '') return { limit: DEFAULT_LIMIT, note: null };
  const n = typeof raw === 'number' ? raw : typeof raw === 'string' && /^\s*-?\d+\s*$/.test(raw) ? Number(raw) : NaN;
  if (!Number.isInteger(n)) return { limit: DEFAULT_LIMIT, note: `limit must be a whole number; used ${DEFAULT_LIMIT}.` };
  if (n < 1) return { limit: 1, note: 'limit must be at least 1; used 1.' };
  if (n > MAX_LIMIT) return { limit: MAX_LIMIT, note: `limit is capped at ${MAX_LIMIT}; used ${MAX_LIMIT}.` };
  return { limit: n, note: null };
}

/**
 * Pure. The answer from the scans, newest first or not (they are sorted here). `now` is the
 * moment freshness is measured against.
 */
export function summarizeSnapshots(rows: SnapshotRow[], now: Date, note: string | null = null): ReadCurriculumHealthSnapshotsOutput {
  const checkedAt = now.toISOString();
  if (!rows.length) {
    return { status: 'no_data', checked_at: checkedAt, note: 'No Curriculum Health scan has been recorded, so there is nothing to report. The scan may never have run.' };
  }
  const scans = [...rows].sort((a, b) => new Date(b.scan_timestamp).getTime() - new Date(a.scan_timestamp).getTime());
  const head = scans[0];
  const age = minutesBetween(now, head.scan_timestamp);
  const findings = Array.isArray(head.findings) ? head.findings : [];

  // The newest scan whose status differs from the one before it (older) is where the status changed.
  let change: ReadCurriculumHealthSnapshotsResult['last_status_change'] = null;
  for (let i = 1; i < scans.length; i++) {
    if (scans[i].status !== scans[i - 1].status) {
      change = { at: iso(scans[i - 1].scan_timestamp), from: scans[i].status, to: scans[i - 1].status };
      break;
    }
  }

  const gaps: ReadCurriculumHealthSnapshotsResult['gaps'] = [];
  for (let i = 0; i + 1 < scans.length; i++) {
    const m = minutesBetween(scans[i].scan_timestamp, scans[i + 1].scan_timestamp);
    if (m > STALE_AFTER_MINUTES) gaps.push({ after: iso(scans[i + 1].scan_timestamp), before: iso(scans[i].scan_timestamp), minutes: round1(m) });
  }

  return {
    status: 'ok',
    checked_at: checkedAt,
    latest: {
      scanned_at: iso(head.scan_timestamp),
      health_score: head.health_score,
      status: head.status,
      component_scores: head.component_scores ?? {},
      findings: findings.slice(0, FINDINGS_CAP),
      findings_total: findings.length,
    },
    freshness: {
      age_minutes: round1(age),
      schedule_minutes: SCHEDULE_MINUTES,
      stale_after_minutes: STALE_AFTER_MINUTES,
      overdue: age > STALE_AFTER_MINUTES,
    },
    last_status_change: change,
    last_status_change_note: change ? null
      : `The status was ${head.status} in all ${scans.length} scans examined; it last changed before the oldest of them.`,
    gaps: gaps.slice(0, GAPS_CAP),
    recent: scans.map((s) => ({ scanned_at: iso(s.scan_timestamp), health_score: s.health_score, status: s.status, findings_count: Array.isArray(s.findings) ? s.findings.length : 0 })),
    scans_examined: scans.length,
    note,
    judgment: 'These are facts from the scan. Whether a score matters, whether a gap is an outage or a paused agent, '
      + 'and whether anyone should be told is a person\'s call.',
  };
}

/** The newest `limit` scans. The only database read this tool makes. */
async function readScans(limit: number): Promise<SnapshotRow[]> {
  const rows = await OrchestrationHealth.findAll({
    attributes: ['scan_timestamp', 'health_score', 'status', 'component_scores', 'findings'],
    order: [['scan_timestamp', 'DESC']],
    limit,
    raw: true,
  });
  return rows as unknown as SnapshotRow[];
}

async function run(args: ReadCurriculumHealthSnapshotsArgs, now: () => Date): Promise<string> {
  const { limit, note } = resolveLimit(args?.limit);
  try {
    return JSON.stringify(summarizeSnapshots(await readScans(limit), now(), note));
  } catch (e: unknown) {
    console.warn(JSON.stringify({
      timestamp: new Date().toISOString(), level: 'warn', service: 'backend', event: 'domain_tool_failed', outcome: 'failure',
      error_class: e instanceof Error ? e.constructor.name : 'UnknownError', context: { agent: AGENT_NAME, tool: TOOL_NAME },
    }));
    return JSON.stringify({ error: 'Tool execution failed', message: 'The Curriculum Health scan results could not be read right now.' });
  }
}

/** Run the tool. Returns JSON; never throws. Recorded against the agent like every other tool call. */
export async function readCurriculumHealthSnapshots(args: ReadCurriculumHealthSnapshotsArgs = {}, now: () => Date = () => new Date()): Promise<string> {
  return withToolRecording({ agentName: AGENT_NAME, toolName: TOOL_NAME, surface: 'agent_domain_tool' }, () => run(args, now));
}
