import api from '../utils/api';

/**
 * The two Maya admin screens' API client: the go-live console and the outbound review queue.
 *
 * A deliberate field-for-field mirror of `routes/admin/mayaGoLiveRoutes.ts` and
 * `routes/admin/mayaOutboundRoutes.ts`, the same convention `agentEffectiveAccessApi.ts` and
 * `workforceOrgChartApi.ts` use and for the same reason: a frontend module cannot import a
 * backend type.
 *
 * ## Two things this client deliberately cannot do
 *
 * 1. **It cannot name an approver.** `approveOutbound` takes an id and an optional note. The
 *    server reads who decided off the verified session, so there is no parameter for it here -
 *    not an unused one, not an optional one. The defect this whole queue exists to prevent was a
 *    caller writing `decided_by` itself.
 * 2. **It cannot decide more than one message per call.** There is no `approveAll`, no array
 *    overload, and `mayaConsoleApi.test.ts` asserts that by reading this file. The review page
 *    has no bulk control because this client has nothing to call.
 */

export type MayaMode = 'off' | 'shadow' | 'review' | 'live';
/** The three a person can set. `off` is not one: it is a refusal or the kill switch, not a dial. */
export type MayaPromotionState = 'shadow' | 'review' | 'live';

export interface MayaCapabilityRow {
  capability: string;
  mode: MayaMode;
  reason: string;
  /** Refused BY NAME: there is no dial, so there is nothing to set. SMS, voice, campaigns. */
  refused: boolean;
  /** null for a refused capability, which has no shipped default because it has no dial. */
  default_state: MayaPromotionState | null;
  /** null means nobody has set it and the default is in force. Not the same as 'shadow'. */
  stored_state: MayaPromotionState | null;
  tools: string[];
}

export interface MayaToolRow {
  tool: string;
  belts: string[];
  capability: string;
  effect_class: string;
  /** Compiled into the backend. A grant of an unregistered name would change nothing. */
  registered: boolean;
  /** Present in `ai_agents.tools_granted`. */
  granted: boolean;
}

export interface MayaGrantRequestRow {
  id: string;
  title: string;
  status: string;
  requested_at: string | null;
  requested_by_identity: string;
  tool_name: string;
  capability_id: string;
  needed_by: string;
}

export interface MayaAgentRow {
  id: string;
  agent_name: string;
  enabled: boolean;
  status: string;
  autonomy_level: string | null;
  tools_granted: string[];
}

export interface MayaGoLiveReport {
  /** null when her `ai_agents` row is missing, which the console has to be able to say. */
  agent: MayaAgentRow | null;
  /** `unreadable` is its own state: the mode resolver fails CLOSED, so it is not `clear`. */
  kill_switch: 'active' | 'clear' | 'unreadable';
  capabilities: MayaCapabilityRow[];
  tools: MayaToolRow[];
  grant_requests: MayaGrantRequestRow[];
  outbound: { pending: number };
}

export interface MayaOutboundSummary {
  id: string;
  /** Opaque, e.g. `lead:<uuid>`. Never an email address. */
  recipient_ref: string;
  /** Already masked by the server; there is no unmasked form in any response. */
  recipient_masked: string;
  recipient_display: string | null;
  channel: string;
  subject: string | null;
  /** One line, tags stripped, 280 characters. The full bytes come from `getOutboundMessage`. */
  body_preview: string;
  composed_by: string;
  capability: string;
  correlation_id: string;
  status: string;
  created_at: string;
  expires_at: string;
}

export interface MayaOutboundDetail extends MayaOutboundSummary {
  /** The exact bytes that would leave. Unmasked on purpose: this is the thing being approved. */
  body: string;
  body_hash: string;
  decided_by: string | null;
  decided_at: string | null;
  decision_note: string | null;
  delivered_at: string | null;
  failure_reason: string | null;
  /** OH1o: an Explorer Growth email's brain snapshot (what the brain passed), when it has one. */
  explorer_snapshot?: import('./explorerGrowthApi').BrainSnapshot;
  /** The Governor decision that chose this person and this action, when the message has one. */
  explorer_decision?: ExplorerDecisionContext;
  /**
   * The enrollment an admin could open read-only for this recipient, resolved server-side
   * from `recipient_ref`. NULL is the common and correct answer: most Explorers are leads
   * who never enrolled, and `org_member:` / `visitor:` refs have no account at all.
   */
  enrollment_id?: string | null;
  /** The composed confidence percentage and every input behind it, when any input was recorded. */
  confidence?: MayaOutboundConfidence;
  /**
   * Whether the pacing rules would let this message leave right now.
   *
   * ADVISORY ON THIS SCREEN. It is measured again at the moment of the click, inside
   * `approveOutbound`, and that measurement is the one that decides. A screen may never be the
   * gate: this value can be seconds stale, and its only job is to stop a reviewer being surprised
   * by a refusal they could have been told about.
   */
  pacing?: MayaOutboundPacing;
}

/** One measured input behind the confidence percentage. */
export interface MayaConfidenceInput {
  key: string;
  label: string;
  why: string;
  weight: number;
  measured: string;
  /** 0..1, or null when nothing was recorded. Never a zero standing in for "unknown". */
  normalized: number | null;
  recorded: boolean;
}

export interface MayaOutboundConfidence {
  /** 0..100, or null when not one input was recorded. A null is "no score", not "zero". */
  percent: number | null;
  /** Share of the total weight that was actually recorded. Low means a thin score. */
  coverage: number;
  inputs: MayaConfidenceInput[];
  caveats: string[];
}

export interface MayaPacingCheck {
  rule: string;
  passed: boolean;
  detail: string;
  exempt?: boolean;
}

export interface MayaOutboundPacing {
  allowed: boolean;
  refusal?: string;
  message?: string;
  checks: MayaPacingCheck[];
}

/** One decided message, as the history list carries it. No body: clicking fetches the detail. */
export interface MayaOutboundHistoryRow {
  id: string;
  recipient_ref: string;
  recipient_masked: string;
  recipient_display: string | null;
  channel: string;
  subject: string | null;
  composed_by: string;
  capability: string;
  correlation_id: string;
  status: string;
  decided_by: string | null;
  decided_at: string | null;
  /** Whether a person decided it, the automation did, or nobody has. */
  decided_by_kind: 'human' | 'automation' | 'nobody';
  decision_note: string | null;
  delivered_at: string | null;
  failure_reason: string | null;
  created_at: string;
  /** Null means "not measured on this page", never "sent instantly". */
  gap_minutes_since_previous_send: number | null;
}

export interface MayaOutboundHistoryTotals {
  sent: number;
  rejected: number;
  failed: number;
  expired: number;
  pending: number;
  decided_by_human: number;
  decided_by_automation: number;
}

/** One automation control, and the honest truth about whether it does anything yet. */
export interface MayaAutomationControl {
  key: string;
  label: string;
  what_it_does: string;
  state: 'enforced' | 'on' | 'off' | 'not_built' | 'unreadable';
  value: string | null;
  /** True only when a person can change it today. Everything is false in this build. */
  settable: boolean;
  blocked_until: string | null;
}

/** One action the Governor weighed. `chosen` marks the one it took; exactly one can be true. */
export interface DecisionCandidate {
  action_type: string;
  campaign_key: string | null;
  priority_tier: number | null;
  intra_tier_score: number | null;
  rationale: string[];
  chosen: boolean;
}

/** An action that was available and deliberately not taken. */
export interface DecisionSuppressed {
  action_type: string;
  campaign_key: string | null;
  reason: string;
}

/** A library asset the decision attached. */
export interface DecisionAsset {
  title: string | null;
  asset_type: string | null;
  url: string | null;
}

/**
 * Why this message exists, as the Governor recorded it. Mirrors
 * `backend/src/services/explorerGrowth/drafts/explorerDecisionContext.ts`; the two move together.
 */
export interface ExplorerDecisionContext {
  decision_id: string;
  decision_date: string;
  /** 'shadow' means the decision was recorded without being marked executed. */
  mode: string;
  primary_state: string | null;
  overlays: string[];
  e_score: number | null;
  i_score: number | null;
  f_score: number | null;
  selected_action: string | null;
  reason: string;
  candidates: DecisionCandidate[];
  suppressed: DecisionSuppressed[];
  assets: DecisionAsset[];
  ai_involved: boolean;
  ai_rationale: string | null;
  ruleset_version: string;
  executed: boolean;
}

export interface MayaOutboundDecision {
  ok: boolean;
  id: string;
  status: string;
}

export function mayaErrorMessage(e: unknown, fallback: string): string {
  const r = e as { response?: { data?: { error?: string } } };
  return r?.response?.data?.error || fallback;
}

export async function getMayaGoLive(): Promise<MayaGoLiveReport> {
  const res = await api.get<MayaGoLiveReport>('/api/admin/maya/golive');
  return res.data;
}

/**
 * Turns her agent row on or off. Enabling is refused with a 403 for anybody but Ali or a
 * super_admin; disabling is open to any admin, because silencing her must never wait on one
 * person. Both answers carry a sentence worth showing verbatim.
 */
export async function setMayaEnabled(
  enabled: boolean, reviewNote: string,
): Promise<{ agent_id: string; enabled: boolean; changed: boolean }> {
  const res = await api.post<{ agent_id: string; enabled: boolean; changed: boolean }>(
    '/api/admin/maya/enable', { enabled, review_note: reviewNote },
  );
  return res.data;
}

/** Moves one capability's dial. Widening is Ali's; narrowing is any admin's. */
export async function setMayaCapabilityState(
  capability: string, state: MayaPromotionState, reviewNote: string,
): Promise<{ capability: string; state: MayaPromotionState; changed: boolean }> {
  const res = await api.post<{ capability: string; state: MayaPromotionState; changed: boolean }>(
    `/api/admin/maya/capabilities/${encodeURIComponent(capability)}/state`,
    { state, review_note: reviewNote },
  );
  return res.data;
}

export interface OutboundQueuePage {
  pending: MayaOutboundSummary[];
  /** How many rows are in THIS page. */
  count: number;
  /** How many are waiting in total, across every page. */
  total: number;
  limit: number;
  offset: number;
}

/**
 * One page of the queue, plus how big the queue really is.
 *
 * `total` was added on 2026-12-05. Before it, the only number this returned was the page
 * length, and the tab showed it as the queue size: 50, over a queue of 802.
 *
 * The fallbacks exist because the browser may be running against a backend that predates the
 * field (a frontend deploy and a backend deploy are separate events here). An older backend
 * returns no `total`, and falling back to the page length restores exactly the old, wrong
 * behaviour rather than rendering `undefined` - the wrong number is at least a number, and it
 * corrects itself the moment the backend catches up.
 */
export async function listOutboundQueue(limit?: number, offset?: number): Promise<OutboundQueuePage> {
  const params: Record<string, number> = {};
  if (limit) params.limit = limit;
  if (offset) params.offset = offset;
  const res = await api.get<Partial<OutboundQueuePage> & { pending: MayaOutboundSummary[] }>(
    '/api/admin/maya/outbound', Object.keys(params).length ? { params } : undefined,
  );
  const pending = res.data.pending ?? [];
  return {
    pending,
    count: res.data.count ?? pending.length,
    total: res.data.total ?? res.data.count ?? pending.length,
    limit: res.data.limit ?? limit ?? 50,
    offset: res.data.offset ?? offset ?? 0,
  };
}

/** One message, with the bytes. The list does not carry them, so reviewing means fetching one. */
export async function getOutboundMessage(id: string): Promise<MayaOutboundDetail> {
  const res = await api.get<MayaOutboundDetail>(`/api/admin/maya/outbound/${id}`);
  return res.data;
}

/**
 * Approve ONE message and send it. No approver parameter by design: the server reads the decider
 * off the verified session.
 */
export async function approveOutboundMessage(id: string, note?: string): Promise<MayaOutboundDecision> {
  const res = await api.post<MayaOutboundDecision>(
    `/api/admin/maya/outbound/${id}/approve`, note ? { decision_note: note } : {},
  );
  return res.data;
}

/** Reject ONE message. The note is required: a rejection records why. */
export async function rejectOutboundMessage(id: string, note: string): Promise<MayaOutboundDecision> {
  const res = await api.post<MayaOutboundDecision>(
    `/api/admin/maya/outbound/${id}/reject`, { decision_note: note },
  );
  return res.data;
}

/**
 * What was already decided, newest first.
 *
 * Note the path: `outbound-history`, not `outbound/history`. The latter would be captured by the
 * single-message read `GET /api/admin/maya/outbound/:id` depending on router mount order, and
 * answer "a queued message id must be a uuid".
 */
export async function listOutboundHistory(
  params: { limit?: number; status?: string } = {},
): Promise<{ history: MayaOutboundHistoryRow[]; count: number; totals: MayaOutboundHistoryTotals }> {
  const res = await api.get<{ history: MayaOutboundHistoryRow[]; count: number; totals: MayaOutboundHistoryTotals }>(
    '/api/admin/maya/outbound-history',
    Object.keys(params).length ? { params } : undefined,
  );
  return res.data;
}

/**
 * The pacing rules and the state of every automation control.
 *
 * There is deliberately no setter alongside this. Nothing reads an auto-approve threshold yet, and
 * a client that could post one would be the first half of a mechanism whose second half sends mail
 * without a person.
 */
export async function getOutboundAutomation(): Promise<{
  rules: Record<string, unknown>;
  controls: MayaAutomationControl[];
}> {
  const res = await api.get<{ rules: Record<string, unknown>; controls: MayaAutomationControl[] }>(
    '/api/admin/maya/outbound-automation',
  );
  return res.data;
}

export type MayaUpcomingStage = 'ready_to_queue' | 'copy_refused';

export interface MayaUpcomingRow {
  id: string;
  stage: MayaUpcomingStage;
  subject: string;
  recipient_masked: string;
  drafted_at: string;
  age_days: number;
  decision_date: string | null;
  decision_id: string | null;
  refusal_reasons: string[];
  brain_snapshot_present: boolean;
}

export interface MayaUpcomingNotDrafted {
  count: number;
  window_days: number;
  by_date: Array<{ decision_date: string; decided: number; drafted: number }>;
}

export interface MayaOutboundUpcoming {
  ready_to_queue: MayaUpcomingRow[];
  copy_refused: MayaUpcomingRow[];
  not_drafted: MayaUpcomingNotDrafted;
  promotion: { automatic: boolean; explanation: string };
  totals: { ready_to_queue: number; copy_refused: number; oldest_age_days: number | null };
}

/**
 * What the brain has prepared that has not reached the approval queue.
 *
 * Read-only, and there is deliberately no companion that promotes a row into the queue. A message
 * arrives there through the render path, which has a gate on it; a client that could enqueue one
 * from this screen would route around that gate.
 */
export async function listOutboundUpcoming(
  params: { limit?: number; window_days?: number } = {},
): Promise<MayaOutboundUpcoming> {
  const res = await api.get<MayaOutboundUpcoming>(
    '/api/admin/maya/outbound-upcoming',
    Object.keys(params).length ? { params } : undefined,
  );
  return res.data;
}
