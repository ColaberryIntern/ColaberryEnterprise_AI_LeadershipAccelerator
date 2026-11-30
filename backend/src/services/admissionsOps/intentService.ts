/**
 * Applies the intent policy and records it (AO2.3). One transaction writes the audit row and, when the policy says so,
 * the Approvals item, so a failure leaves neither. Idempotent by request_id: replaying a request returns the first
 * result and writes nothing (unique indexes on both tables; the second insert is ignored and the stored row is read).
 * Database failures are not caught here: the route logs them with their error class and answers 500.
 */
import { randomUUID } from 'crypto';
import { sequelize } from '../../config/database';
import AdmissionsOpsAgentLog, { type AgentLogOutcome } from '../../models/AdmissionsOpsAgentLog';
import AdmissionsOpsApproval from '../../models/AdmissionsOpsApproval';
import { ACTIONS } from './agentManifest';
import { decideAllowed, decideIntent, effectiveAction, redactParams, type ActorKind, type IntentType, type Mode } from './intentPolicy';
import { isReadAction, runReadAction, type ReadData, type ReadOutcome, type SourceRef } from './agentReadActions';
import { SourceError } from './sources/sourceTypes';
import { guide, type GuideEvent } from './guide/guideHooks';

export interface Caller { onBehalfOf: string; mgmtRole?: string; actor: ActorKind; agentId: string | null; agentVersion: string | null }
export interface IntentRequest { request_id: string; type: IntentType; screen: string; action?: string; params: Record<string, string> }
/** What a read action returned (AO4.3): its data and every record it read. null for anything that is not a read. */
export interface ReadResult { sample: boolean; data: ReadData; sources: SourceRef[] }
export interface IntentResult { request_id: string; outcome: string; reason: string | null; approval_id: string | null; replayed: boolean; result: ReadResult | null }

/** The default mode (AO2.3). Since AO9.1 each person's mode comes from guide().modeFor; this is what a person with no
 *  mode set is in, and what the agent log's session view reports when it has no person. Operate is not built (M0 Q10). */
export const CURRENT_MODE: Mode = 'answer';

/** What a Guide intent shows on the person's open screen. */
function guideEvent(req: IntentRequest, actionId: string): GuideEvent {
  const screen = actionId.split('.')[0];
  return req.type === 'navigate' ? { type: 'navigate', screen, params: Object.fromEntries(Object.entries(req.params).filter(([k]) => k !== 'title')) }
    : { type: 'annotate', screen, target: (req.params.target ?? '').slice(0, 120), note: (req.params.note ?? '').slice(0, 500) };
}

type StoredRow = { intent_type: string; action: string | null; on_behalf_of: string; actor_kind: string; params: Record<string, unknown> };
async function existing(requestId: string): Promise<{ result: IntentResult; row: StoredRow } | null> {
  const row = await AdmissionsOpsAgentLog.findOne({ where: { request_id: requestId } });
  return row ? { result: { request_id: requestId, outcome: row.outcome, reason: row.reason, approval_id: row.approval_id, replayed: true, result: null }, row } : null;
}

/** A replay is the same request only when the type, action, caller and (redacted) params all match the stored row. */
export function sameRequest(row: StoredRow, req: IntentRequest, caller: Caller): boolean {
  const a = JSON.stringify(Object.entries(row.params ?? {}).sort());
  const b = JSON.stringify(Object.entries(redactParams(req.params)).sort());
  return row.intent_type === req.type && (row.action ?? null) === (req.action ?? null) && row.on_behalf_of === caller.onBehalfOf
    && row.actor_kind === caller.actor && a === b;
}

const strip = (r: ReadOutcome): ReadResult | null => (r.ok ? { sample: r.sample, data: r.data, sources: r.sources } : null);

/**
 * AO4.3: an allowed invoke of a level 1 or 2 read action runs here, before the audit row is written, so the row lists
 * every record it read (sources_read). A read that throws is recorded as 'failed' with its error class; an unknown
 * student or item is 'refused' (not_found). A replay (same request id) never reads: it returns the first outcome with
 * result null and writes no second row, so every read that runs has its own audit row.
 */
async function runRead(id: string, params: Record<string, string>, caller: Caller): Promise<{ read: ReadOutcome | null; failed: string | null }> {
  if (!isReadAction(id)) return { read: null, failed: null };
  try { return { read: await runReadAction(id, params), failed: null }; } catch (err) {
    const errorClass = err instanceof SourceError ? err.error_class : (err as { name?: string })?.name || 'UpstreamUnavailable';
    console.warn(JSON.stringify({ timestamp: new Date().toISOString(), level: 'warn', service: 'backend', event: 'admissions_ops_read_action_failed',
      outcome: 'failure', error_class: errorClass, context: { action: id, actor: caller.actor } }));
    return { read: null, failed: errorClass };
  }
}

export async function handleIntent(req: IntentRequest, caller: Caller): Promise<IntentResult> {
  const prior = await existing(req.request_id);
  if (prior) {
    // A request id reused for a DIFFERENT request (another action, student, caller or type) runs nothing. The refusal
    // is logged under its own id, so no read can ever happen without an audit row.
    if (!sameRequest(prior.row, req, caller)) {
      await AdmissionsOpsAgentLog.bulkCreate([{
        request_id: `reuse-${randomUUID()}`, actor_kind: caller.actor, agent_id: caller.agentId, agent_version: caller.agentVersion,
        on_behalf_of: caller.onBehalfOf, mode: CURRENT_MODE, intent_type: req.type, screen: req.screen, action: req.action ?? null,
        level: null, params: { ...redactParams(req.params), reused_request_id: req.request_id }, sources_read: [], outcome: 'refused',
        reason: 'request_id_reused', approval_id: null,
      }]);
      return { request_id: req.request_id, outcome: 'refused', reason: 'request_id_reused', approval_id: null, replayed: true, result: null };
    }
    // A replay NEVER reads. Stored params are redacted (two different email searches look alike), so a replay cannot be
    // proven to be the same read; running one would be a read with no audit row. The first outcome comes back with
    // result null; to read again, send a new request id, which is logged like any other call.
    return prior.result;
  }
  // Rule 4 (intentPolicy): more than one recipient makes any draft level 5; the approval row carries that level.
  const action = effectiveAction(req.action ? ACTIONS.get(req.action) ?? null : null, req.params);
  // AO9.1: the person's own mode, and the global switch (off: every agent intent is refused, and the refusal is logged).
  const hooks = guide();
  const mode = await hooks.modeFor(caller.onBehalfOf);
  const off = caller.actor === 'agent' && !(await hooks.agentEnabled());
  const policy = off ? { outcome: 'refused' as const, reason: 'agent_turned_off', createApproval: false } : decideIntent({ type: req.type, actor: caller.actor, mode, action });
  let decision: { outcome: string; reason: string | null; createApproval: boolean } = policy;
  let read: ReadOutcome | null = null;
  if (policy.outcome === 'done' && req.type === 'invoke' && action && action.level <= 2) {
    const r = await runRead(action.id, req.params, caller);
    read = r.read;
    if (r.failed) decision = { outcome: 'failed', reason: r.failed, createApproval: false };
    else if (read && !read.ok) decision = { outcome: 'refused', reason: read.reason, createApproval: false };
  }
  const sourcesRead: SourceRef[] = read?.ok ? read.sources : [];
  const out = await sequelize.transaction(async (t): Promise<IntentResult> => {
    let approvalId: string | null = null;
    if (decision.createApproval && action) {
      const [approval] = await AdmissionsOpsApproval.findOrCreate({
        where: { request_id: req.request_id },
        defaults: {
          request_id: req.request_id, action: action.id, level: action.level, screen: req.screen, summary: (req.params.title ?? '').trim().slice(0, 200) || action.label,
          params: req.params, prepared_by_kind: caller.actor, prepared_by: caller.actor === 'agent' ? (caller.agentId ?? 'agent') : caller.onBehalfOf,
          on_behalf_of: caller.onBehalfOf,
        },
        transaction: t,
      });
      approvalId = approval.id;
    }
    const rowId = randomUUID();
    await AdmissionsOpsAgentLog.bulkCreate([{
      id: rowId, request_id: req.request_id, actor_kind: caller.actor, agent_id: caller.agentId, agent_version: caller.agentVersion,
      on_behalf_of: caller.onBehalfOf, mode, intent_type: req.type, screen: req.screen, action: action?.id ?? req.action ?? null,
      level: action?.level ?? null, params: redactParams(req.params), sources_read: sourcesRead, outcome: decision.outcome as AgentLogOutcome, reason: decision.reason,
      approval_id: approvalId,
    }], { ignoreDuplicates: true, transaction: t });
    // Did OUR row land? Two first-time calls with one new request id can both get here; the unique index keeps one row.
    // The loser's insert was ignored, so it answers as a replay of the winner and returns no data: nothing it read is
    // handed out without an audit row of its own (AO4.4 hardening).
    const stored = await AdmissionsOpsAgentLog.findOne({ where: { request_id: req.request_id }, transaction: t });
    if (stored && stored.id !== rowId) {
      return { request_id: req.request_id, outcome: stored.outcome, reason: stored.reason, approval_id: stored.approval_id, replayed: true, result: null };
    }
    return { request_id: req.request_id, outcome: decision.outcome, reason: decision.reason, approval_id: approvalId, replayed: false, result: read ? strip(read) : null };
  });
  // AO9.1 Guide: an agent's navigate or annotate that the policy allowed (Guide mode) reaches the person's open screen,
  // after its audit row committed. A replay pushes nothing.
  if (!out.replayed && out.outcome === 'done' && caller.actor === 'agent' && action && (req.type === 'navigate' || req.type === 'annotate')) {
    hooks.publish(caller.onBehalfOf, guideEvent(req, action.id));
  }
  return out;
}

export type DecideResult =
  | { status: 'decided'; approval_id: string; decision: 'approved' | 'held'; decided_by: string; already: boolean }
  | { status: 'refused'; reason: string }
  | { status: 'not_found' };

/** A person approves or holds an item. The first decision stands; deciding again is a no-op that returns it. */
export async function decideApproval(id: string, decision: 'approve' | 'hold', caller: Caller, requestId: string): Promise<DecideResult> {
  const item = await AdmissionsOpsApproval.findByPk(id);
  if (!item) return { status: 'not_found' };
  // Decision rows are namespaced, so a caller-supplied id can never collide with (and silently drop into) another row;
  // the same decision replayed with the same id is still recorded once.
  const logDecision = (outcome: 'done' | 'refused', reason: string | null) => AdmissionsOpsAgentLog.bulkCreate([{
    request_id: `decide:${requestId}`.slice(0, 64), actor_kind: caller.actor, agent_id: caller.agentId, agent_version: caller.agentVersion,
    on_behalf_of: caller.onBehalfOf, mode: CURRENT_MODE, intent_type: 'decide', screen: 'approvals', action: item.action, level: item.level,
    params: { decision }, sources_read: [], outcome, reason, approval_id: item.id,
  }], { ignoreDuplicates: true });
  const allowed = decideAllowed(caller.actor, caller.mgmtRole, item.level);
  if (!allowed.ok) {
    await logDecision('refused', allowed.reason);
    return { status: 'refused', reason: allowed.reason };
  }
  if (item.status !== 'open') {
    return { status: 'decided', approval_id: item.id, decision: item.status as 'approved' | 'held', decided_by: item.decided_by ?? '', already: true };
  }
  const next = decision === 'approve' ? 'approved' : 'held';
  // Guarded update: only an open item changes, so two people deciding at once cannot both win.
  const [changed] = await AdmissionsOpsApproval.update(
    { status: next, decided_by: caller.onBehalfOf, decided_at: new Date() },
    { where: { id, status: 'open' } },
  );
  if (changed === 0) {
    const now = await AdmissionsOpsApproval.findByPk(id);
    return { status: 'decided', approval_id: id, decision: now!.status as 'approved' | 'held', decided_by: now!.decided_by ?? '', already: true };
  }
  // A person's decision is in the audit trail too, not only in decided_by.
  await logDecision('done', next);
  return { status: 'decided', approval_id: id, decision: next, decided_by: caller.onBehalfOf, already: false };
}

export async function countOpenApprovals(): Promise<number> {
  return AdmissionsOpsApproval.count({ where: { status: 'open' } });
}
