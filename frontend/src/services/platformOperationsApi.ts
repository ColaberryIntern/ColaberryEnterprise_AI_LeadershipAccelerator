/**
 * The Platform Operations client.
 *
 * These types are the twin of `backend/src/services/platformOperations/fleetTypes.ts`. The
 * frontend cannot import backend code, so the shape is restated here deliberately — the same
 * arrangement `mgmtSectionGate`'s unlisted-path table has with `adminNav.ts`. If the two
 * drift, the page renders `undefined` where a status word belongs, so keep them together.
 */
import api from '../utils/api';

export type Tone = 'ok' | 'bad' | 'warn' | 'off';
export type Coverage = 'reporting' | 'never_reported';

export interface LiveFleetRow {
  agent_name: string;
  schedule: string;
  schedule_label: string;
  schedule_source: 'override' | 'registry';
  runs_in_window: number;
  last_fire_at: string | null;
  coverage: Coverage;
  status: string;
  tone: Tone;
}

export interface ProposedRegistryRow {
  agent_name: string;
  trigger_type: 'cron';
  schedule: string | null;
  enabled: false;
  reason: string;
}

export interface UntrackedTimerRow {
  location: string;
  kind: 'cron' | 'interval';
  schedule: string | null;
  reports_as: string | null;
  reason: 'reports under no name' | 'name is not in the registry';
  proposed_row: ProposedRegistryRow;
  status: string;
  tone: Tone;
}

export interface LastRunRow {
  agent_name: string;
  schedule: string;
  schedule_label: string;
  last_fire_at: string | null;
  duration_ms: number | null;
  outcome: 'OK' | 'Failed' | 'No record';
  error_class: string;
  trace_id: string | null;
  tone: Tone;
}

export interface SilentRow {
  agent_name: string;
  schedule: string;
  schedule_label: string;
  expected_interval_ms: number | null;
  last_success_at: string | null;
  silent_for_ms: number | null;
  overdue_factor: number | null;
  status: string;
  tone: Tone;
}

export interface FleetCoverage {
  lookback_days: number;
  registry_cron_agents: number;
  reporting: number;
  never_reported: number;
  timer_sites: number;
  untracked_sites: number;
}

export interface FleetPanels {
  window_hours: number;
  generated_at: string;
  coverage: FleetCoverage;
  live: LiveFleetRow[];
  untracked: UntrackedTimerRow[];
  runs: LastRunRow[];
  silent: SilentRow[];
}

/**
 * Deliberately NOT caught here.
 *
 * Most admin pages swallow a failed read and render an empty shell. On a health page empty
 * panels read as "nothing is scheduled", which is the most dangerous wrong answer this
 * surface can give. The caller is expected to catch and say the read failed.
 */
export async function getFleetPanels(params: { windowHours?: number } = {}): Promise<FleetPanels> {
  const res = await api.get<FleetPanels>('/api/admin/system/operations/fleet', {
    params: params.windowHours ? { window_hours: params.windowHours } : undefined,
  });
  return res.data;
}

// --- Failures tab (twin of backend/src/services/platformOperations/failuresTypes.ts) ---

export type FailureSource = 'agent_run' | 'dead_letter' | 'campaign_error';

export interface FailureItem {
  source: FailureSource;
  id: string;
  job: string;
  at: string;
  error_text: string;
  error_text_truncated: boolean;
  error_class: string | null;
  run_ref: string | null;
  detail: string | null;
  stack_trace: string | null;
  resolved: boolean | null;
}

export interface FailuresPage {
  generated_at: string;
  days: number;
  source: FailureSource | 'all';
  limit: number;
  counts: Record<FailureSource, number>;
  items: FailureItem[];
}

/** Not caught here, for the reason given on getFleetPanels: an empty list reads as "nothing broke". */
export async function getFailures(
  params: { days?: number; source?: FailureSource | 'all'; limit?: number } = {},
): Promise<FailuresPage> {
  const res = await api.get<FailuresPage>('/api/admin/system/operations/failures', { params });
  return res.data;
}

// --- New since last look (twin of backend/src/services/platformOperations/coverageWatch/coverageWatchTypes.ts) ---

export type SnapshotItemKind = 'unwatched_timer' | 'silent_row';

export interface CoverageChange {
  kind: SnapshotItemKind;
  key: string;
  label: string;
  location: string | null;
  schedule: string | null;
  first_seen: string;
  first_seen_exact: boolean;
}

export interface CoverageRecovery {
  kind: SnapshotItemKind;
  key: string;
  label: string;
  location: string | null;
  last_seen: string;
}

export interface CoverageNewSince {
  since: string;
  latest_snapshot: string | null;
  baseline_snapshot: string | null;
  tracking_since: string | null;
  missing_days: string[];
  totals: { timer_sites: number; untracked_sites: number; silent_rows: number } | null;
  new_unwatched: CoverageChange[];
  new_silent: CoverageChange[];
  recovered: CoverageRecovery[];
}

/** Not caught here, for the reason given on getFleetPanels: an empty panel reads as "nothing changed". */
export async function getCoverageNewSince(since?: string): Promise<CoverageNewSince> {
  const res = await api.get<CoverageNewSince>('/api/admin/system/operations/fleet/new-since', {
    params: since ? { since } : undefined,
  });
  return res.data;
}
