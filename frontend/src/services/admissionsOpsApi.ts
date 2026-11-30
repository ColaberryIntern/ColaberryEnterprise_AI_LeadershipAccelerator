import api from '../utils/api';

/**
 * admissionsOpsApi: the Admissions & Ops Command Center's data calls (AO2.1 onward). Every call is under
 * /api/admin/admissions-ops, gated 'admissions_ops' on the server. Shapes mirror
 * backend/src/services/admissionsOps/todaySchema.ts exactly.
 */
export type SourceStatus = 'ok' | 'stale' | 'down' | 'not_connected';
export type SystemId = 'ghl' | 'app_colaberry' | 'retool' | 'tfc' | 'paysimple' | 'gmail' | 'zendesk' | 'sheets';
export type SectionId = 'admissions' | 'communications' | 'students' | 'payments' | 'compliance' | 'events';

export interface SystemState { id: SystemId; name: string; record_for: string; status: SourceStatus; synced_at: string | null }

export interface QueueItem {
  id: string;
  section: SectionId;
  when: 'today' | 'this_week';
  trigger: string;
  subject: { kind: 'student' | 'group'; label: string; ref: string | null };
  why: string;
  systems_checked: SystemId[];
  next_step: string;
  approval: 'read_only' | 'needs_approval' | 'bulk_needs_approval';
  pulled_at: string | null;
  down_systems: SystemId[];
}

export interface EnrollmentTarget {
  target: number; confirmed_paid: number; days_left: number; assumed_rate: number;
  remaining: number; daily_required: number; prospects_needed: number;
  source: SystemId; pulled_at: string | null;
  /** AO5.2: the period and who set the target (null on the sample). */
  period_label: string | null; ends_on: string | null; set_by: string | null; set_at: string | null;
}

/** AO5.2: four separate counts for the target period. */
export interface Funnel { registrations: number; confirmed_paid: number; activated: number; engaged: number; source: SystemId; pulled_at: string }
/** AO5.2: a trigger that checked nothing today, and why. */
export interface TriggerCheck { trigger: string; label: string; outcome: 'suppressed' | 'needs_system' | 'not_run'; detail: string }

export interface TodayPayload {
  sample: boolean;
  generated_at: string;
  briefing: { headline: string; start_with: string | null; detail: string };
  /** Null when no target covers today (live). */
  target: EnrollmentTarget | null;
  funnel: Funnel | null;
  checks: TriggerCheck[];
  alerts_checked_at: string | null;
  sections: Array<{ id: SectionId; label: string; count: number; systems: SystemId[] }>;
  queue: QueueItem[];
  may_do: Array<{ level: number; name: string; rule: string }>;
  systems: SystemState[];
  /** AO3.4: 'live' when the systems card is the stored sync state; 'sample' when it is invented too. */
  systems_source: 'sample' | 'live';
}

export async function getToday(): Promise<TodayPayload> {
  const { data } = await api.get<TodayPayload>('/api/admin/admissions-ops/today');
  return data;
}

/** AO3.4: one system as Setup shows it. Mirrors backend routes/admin/admissionsOpsSystemsRoutes.ts. */
export interface SystemFreshness extends SystemState {
  connection: 'live' | 'fixture';
  connects_via: string;
  agent_reads: string;
  needed: string | null;
  last_checked_at: string | null;
  error_class: string | null;
  stale_after_min: number;
}
export interface SystemsPayload { generated_at: string; systems: SystemFreshness[] }

export async function getSystems(): Promise<SystemsPayload> {
  const { data } = await api.get<SystemsPayload>('/api/admin/admissions-ops/systems');
  return data;
}

/** Run the health check now (read-only against every system) and return the result. */
export async function checkSystems(): Promise<SystemsPayload> {
  const { data } = await api.post<SystemsPayload>('/api/admin/admissions-ops/systems/check');
  return data;
}

/** AO2.3: one request to the agent control surface. Mirrors backend routes/admin/admissionsOpsAgentRoutes.ts. */
export interface IntentRequest {
  request_id: string;
  type: 'navigate' | 'invoke' | 'annotate';
  screen: string;
  action?: string;
  params?: Record<string, string>;
}
export interface IntentResult { request_id: string; outcome: 'done' | 'drafted' | 'sent_to_approval' | 'refused'; reason: string | null; approval_id: string | null; replayed: boolean }

export async function postIntent(body: IntentRequest): Promise<IntentResult> {
  const { data } = await api.post<IntentResult>('/api/admin/admissions-ops/agent/intents', body);
  return data;
}

export async function getApprovalCount(): Promise<number> {
  const { data } = await api.get<{ open: number }>('/api/admin/admissions-ops/approvals/count');
  return data.open;
}

/** A request id that is unique per click, so a retried POST is recorded once. */
export function newRequestId(): string {
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  return c?.randomUUID ? c.randomUUID() : `r-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}
