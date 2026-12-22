/**
 * Grant-ready tool requests on the approver's board (CC-20261222-tmag, Ali 2026-12-22: "my request should come in
 * through synapse - that's the only thing I'm looking at").
 *
 * THE GAP THIS CLOSES. `approve_to_build` moves a tool request to status `approved`, stage `build`
 * (boardAllRequests.stageOf), and the approver's queue only reads `submitted`. When the tool later merges and reaches the
 * running build, nothing brought the request back to Ali: the three steps left (confirm the capability, grant the tool,
 * switch the agent on) lived only on admin screens he does not open. Found on Mihret's design_token_drift_scan request
 * a3d013b3: approved Dec 17, merged Dec 21 (PR 4937), and on Dec 22 still no confirmation, no grant, agent disabled.
 *
 * WHAT IS READY. A tool request that is `approved`, kind `tool`, whose latest decision is `approve_to_build`, whose tool
 * is now registered for its agent in THIS build (domainAgentToolNames), and where at least one of the three steps is not
 * done. A tool that is not registered is not shown: it is not built yet, so there is nothing to grant.
 *
 * WHO. Super Admin only, for the whole operation, checked up front against admin_users.role for the VERIFIED board
 * email. The confirmation service keeps its own super_admin rule and refuses by name on top of this; the grant service
 * keeps its approver rules (never the requester). This route adds a gate and removes none.
 *
 * THE THREE WRITES, IN ORDER, EACH IDEMPOTENT. confirm (skipped when the capability is already confirmed), grant
 * (grantToolToAgent: a repeat is `unchanged`), enable (skipped when already on; reactivateAgent at `observe`, the level
 * every enabled domain agent runs at today). They are NOT one transaction: the confirmation and grant services each own
 * their own write and the grant takes a row lock in its own transaction. Instead the order is chosen so every partial
 * state is a valid state (confirmed-not-granted is "eligible"; granted-not-enabled is "held, cannot run"), and a replay
 * resumes at the first step not done. A refusal at any step stops there and names every reason.
 *
 * Failure modes handled: not found (404), not ready (409 with why), not a Super Admin (403 by name), evidence refused
 * (409 with every issue), grant refused (409 with every issue), a store read failing (500, logged by the route).
 * Not handled here: rolling back an earlier step when a later one is refused (by design, see above).
 */
import type { EvidenceRecord } from '../agentDomain/promotionContract';

export interface ReadyRow {
  id: string; title: string; requestedBy: string; domainKey: string; agentId: string; agentName: string; toolName: string;
  capabilityId: string; environment: string; datasets: string[]; judgedThreshold: string; lastVerb: string | null;
  status: string; kind: string; toolsGranted: string[]; agentEnabled: boolean; ticketUrl: string | null;
}

export interface GrantReadyItem {
  id: string; title: string; from: string; agentName: string; toolName: string; capabilityId: string; ticketUrl: string | null;
  steps: { confirmed: boolean; granted: boolean; enabled: boolean };
  /** A starting point for the evidence; the approver reads and edits it before confirming. Never sent unless he confirms. */
  evidenceDraft: { kind: string; source: string; observed_at: string; evaluated_by: string; summary: string };
}

export type StepOutcome = 'recorded' | 'already';
export interface GrantReadyResult { id: string; confirmed: StepOutcome; granted: StepOutcome; enabled: StepOutcome }

export class GrantReadyRefused extends Error {
  constructor(readonly status: 403 | 404 | 409, message: string, readonly errorClass: string, readonly issues: Array<{ rule: string; detail: string }> = []) {
    super(message);
    this.name = 'GrantReadyRefused';
  }
}

export interface GrantReadyDeps {
  loadRows(id?: string): Promise<ReadyRow[]>;
  registeredTools(agentName: string): string[];
  confirmedIds(): Promise<string[]>;
  roleOf(email: string): Promise<string | null>;
  confirm(args: { email: string; actorRole: string; capabilityId: string; evidence: Partial<EvidenceRecord> }): Promise<void>;
  grant(args: { agentId: string; toolName: string; capabilityId: string; approvedBy: string; proposedBy: string;
    changeRequestId: string; environment: string; datasets: string[] }): Promise<{ unchanged: boolean }>;
  enable(agentId: string): Promise<void>;
}

const day = (now: Date) => now.toISOString().slice(0, 10);

/** Pure. Null when the request is not grant-ready (not built, not an approve-to-build tool request, or all three done). */
export function gradeReady(r: ReadyRow, registered: string[], confirmed: Set<string>, viewer: string, now: Date): GrantReadyItem | null {
  if (r.kind !== 'tool' || r.status !== 'approved' || r.lastVerb !== 'approve_to_build') return null;
  if (!registered.includes(r.toolName)) return null;
  const steps = { confirmed: confirmed.has(r.capabilityId), granted: r.toolsGranted.includes(r.toolName), enabled: r.agentEnabled };
  if (steps.confirmed && steps.granted && steps.enabled) return null;
  return {
    id: r.id, title: r.title, from: r.requestedBy, agentName: r.agentName, toolName: r.toolName, capabilityId: r.capabilityId,
    ticketUrl: r.ticketUrl, steps,
    evidenceDraft: {
      kind: 'Builder acceptance evidence reviewed by the approver',
      source: r.ticketUrl ?? `tool request ${r.id}`,
      observed_at: day(now),
      evaluated_by: viewer,
      summary: r.judgedThreshold ? `Reviewed against the request's own success measure: ${r.judgedThreshold}` : '',
    },
  };
}

export async function listGrantReady(viewer: string, deps: GrantReadyDeps, now = new Date()): Promise<GrantReadyItem[]> {
  const [rows, ids] = await Promise.all([deps.loadRows(), deps.confirmedIds()]);
  const confirmed = new Set(ids);
  return rows.map((r) => gradeReady(r, deps.registeredTools(r.agentName), confirmed, viewer, now)).filter((x): x is GrantReadyItem => x !== null);
}

/** Confirm, grant, enable: each only when not done yet. Throws GrantReadyRefused for every refusal. */
export async function completeGrantReady(id: string, actor: string, evidence: Partial<EvidenceRecord>, deps: GrantReadyDeps, now = new Date()): Promise<GrantReadyResult> {
  const role = await deps.roleOf(actor);
  if (role !== 'super_admin') {
    throw new GrantReadyRefused(403, 'Only a Super Admin confirms a capability and grants its tool.', 'NotSuperAdmin',
      [{ rule: 'confirmer_not_super_admin', detail: 'Only a Super Admin may move a capability out of draft. Owner ruling, 4 Nov 2026.' }]);
  }
  const [row] = await deps.loadRows(id);
  if (!row) throw new GrantReadyRefused(404, 'No such tool request.', 'NotFound');
  const ids = await deps.confirmedIds();
  const item = gradeReady(row, deps.registeredTools(row.agentName), new Set(ids), actor, now);
  if (!item) {
    const built = deps.registeredTools(row.agentName).includes(row.toolName);
    const why = !built ? `${row.toolName} is not in the running build yet, so there is nothing to grant.`
      : row.lastVerb !== 'approve_to_build' || row.status !== 'approved' ? 'This request was not approved to build.'
        : 'Already confirmed, granted and switched on.';
    throw new GrantReadyRefused(409, why, 'NotGrantReady');
  }
  const out: GrantReadyResult = { id, confirmed: 'already', granted: 'already', enabled: 'already' };
  if (!item.steps.confirmed) {
    await deps.confirm({ email: actor, actorRole: role, capabilityId: row.capabilityId, evidence });
    out.confirmed = 'recorded';
  }
  const g = await deps.grant({ agentId: row.agentId, toolName: row.toolName, capabilityId: row.capabilityId, approvedBy: actor,
    proposedBy: row.requestedBy, changeRequestId: row.id, environment: row.environment, datasets: row.datasets });
  out.granted = g.unchanged ? 'already' : 'recorded';
  if (!row.agentEnabled) { await deps.enable(row.agentId); out.enabled = 'recorded'; }
  return out;
}
