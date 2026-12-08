/**
 * govAwardService (GV3.4): the award flow the board routes call. Rules: govAward.ts. Storage: govAwardStore.ts.
 * Basecamp: govAwardDeliveryList.ts (the delivery list + the approval comment, both through GV3.3's client and ledger).
 *
 *   recordResult   won | lost | pass (+ reason). Once per contract: the same result again is the same record (200), a
 *                  different one is 409. Won asks Ali to approve (next: ali_approves); delivery does NOT start here.
 *   approveAward   Ali only (the route guards it). Only after won (409 otherwise). One transaction moves the SAME delivery
 *                  project to building and records the approval; then the delivery list is opened. A Basecamp failure leaves
 *                  the approval recorded and reports the list as failed; the same approve call retries the list only.
 *   status         where the contract stands (result, approval, list, the next step) and what this person may do.
 *
 * Lost / Pass and the gov ticket: the design closes the contract with the reason. GV3.3's event contract (govBasecamp
 * govEventSchema) has no result event: `submitted` needs the portal receipt and package PDFs and `approval_recorded` is an
 * approval, so neither fits. TODO(GV3.3 follow-up): add a `result_recorded` event to govBasecamp (comment with the reason,
 * then close, under the house close rule) and emit it from recordResult for lost/pass. Until then the result and its
 * reason are recorded here and shown on the card, and the ticket stays open; no second Basecamp writer is invented.
 */
import { allowedNext, nextStep, decideRecord, type ApprovalRecord, type NextStep, type RecordResultInput, type ResultRecord } from './govAward';
import type { GovAwardStore } from './govAwardStore';
import type { DeliveryListOutcome, DeliveryListInput } from './govAwardDeliveryList';
import { centralTime } from './govBasecamp';

export const RESULT_CLOSE_TODO = 'The gov ticket is not closed yet: GV3.3 has no result event to close it with (TODO). The reason is recorded here.';

export interface AwardDeps {
  store: GovAwardStore;
  deliveryList: (input: DeliveryListInput) => Promise<DeliveryListOutcome>;
}

export interface ResultView { result: ResultRecord['result']; reason: string | null; recordedBy: string; recordedAt: string; recordedAtCt: string }
export interface ApprovalView { approvedBy: string; approvedAt: string; approvedAtCt: string; listUrl: string | null }
export interface AwardStatus {
  projectId: string; title: string; projectStatus: string; result: ResultView | null; approval: ApprovalView | null; next: NextStep;
}

export type ServiceOut<T> = { status: number; body: T | { error: string; error_class: string } };

const resultView = (r: ResultRecord): ResultView => ({ result: r.result, reason: r.reason, recordedBy: r.recordedBy, recordedAt: r.recordedAt,
  recordedAtCt: centralTime(r.recordedAt) });
const approvalView = (a: ApprovalRecord): ApprovalView => ({ approvedBy: a.approvedBy, approvedAt: a.approvedAt, approvedAtCt: centralTime(a.approvedAt),
  listUrl: a.listUrl });
const notFound = { status: 404, body: { error: 'That gov contract is not on file.', error_class: 'NotFound' } };

function log(event: string, context: Record<string, unknown>): void {
  console.log(JSON.stringify({ timestamp: new Date().toISOString(), level: 'info', service: 'gov-award', event, outcome: 'success', context }));
}

/** Where the contract stands. Null when it is not a gov delivery project. */
export async function awardStatus(projectId: string, deps: AwardDeps): Promise<AwardStatus | null> {
  const project = await deps.store.project(projectId);
  if (!project) return null;
  const [result, approval] = await Promise.all([deps.store.result(projectId), deps.store.approval(projectId)]);
  return { projectId, title: project.name, projectStatus: project.status, result: result ? resultView(result) : null,
    approval: approval ? approvalView(approval) : null, next: nextStep(result, approval) };
}

export interface RecordOut { created: boolean; result: ResultView; next: NextStep; ticket: 'open' | 'close_todo'; note: string | null }

/** Record won | lost | pass. Validation (and the reason rule) is the route's (RecordResultBody). */
export async function recordResult(projectId: string, input: RecordResultInput, by: string, deps: AwardDeps): Promise<ServiceOut<RecordOut>> {
  if (!(await deps.store.project(projectId))) return notFound;
  const decided = decideRecord(await deps.store.result(projectId), input.result);
  if (decided.kind === 'conflict') {
    return { status: 409, body: { error: `This contract's result is already recorded as ${decided.record.result} (by ${decided.record.recordedBy}, ${centralTime(decided.record.recordedAt)}).`, error_class: 'ResultAlreadyRecorded' } };
  }
  let record: ResultRecord, created = false;
  if (decided.kind === 'same') record = decided.record;
  else {
    const ins = await deps.store.insertResult({ projectId, result: input.result, reason: input.reason ?? null, by });
    // Lost a race with a different result: the first one stands, this one is a conflict.
    if (!ins.created && ins.record.result !== input.result) {
      return { status: 409, body: { error: `This contract's result is already recorded as ${ins.record.result}.`, error_class: 'ResultAlreadyRecorded' } };
    }
    record = ins.record; created = ins.created;
  }
  const closes = allowedNext(record.result) === 'closed';
  if (created) log('gov_award_result_recorded', { project_id: projectId, result: record.result });
  return { status: created ? 201 : 200, body: { created, result: resultView(record), next: nextStep(record, await deps.store.approval(projectId)),
    ticket: closes ? 'close_todo' : 'open', note: closes ? RESULT_CLOSE_TODO : null } };
}

export interface ApproveOut {
  created: boolean; approval: ApprovalView; projectStatus: string; next: NextStep; deliveryList: DeliveryListOutcome;
}

/** Ali approves the award: the project moves to building (one transaction), then the delivery list opens (retryable). */
export async function approveAward(projectId: string, who: { email: string; name?: string | null }, deps: AwardDeps): Promise<ServiceOut<ApproveOut>> {
  const out = await deps.store.approve(projectId, who.email);
  if (out.kind === 'not_found') return notFound;
  if (out.kind === 'not_won') {
    return { status: 409, body: { error: out.result ? `The result is ${out.result}: only a won contract is approved for delivery.` : 'Record the result as won first; then Ali approves the award.', error_class: 'NotWon' } };
  }
  if (out.kind === 'refused') {
    return { status: 409, body: { error: `The project is in ${out.status}; approval moves a project to building only from discovery, contracting, architecture or design.`, error_class: 'StatusNotMovable' } };
  }
  const project = await deps.store.project(projectId);
  const title = project?.name ?? 'gov contract';
  if (out.created) log('gov_award_approved', { project_id: projectId, from: out.approval.statusFrom });
  const deliveryList = await deps.deliveryList({ projectId, title, approval: out.approval, approverDisplay: who.name ?? null });
  const approval = deliveryList.state === 'created' || deliveryList.state === 'already'
    ? { ...out.approval, listId: deliveryList.listId, listUrl: deliveryList.listUrl } : out.approval;
  return { status: out.created ? 201 : 200, body: { created: out.created, approval: approvalView(approval), projectStatus: project?.status ?? out.statusTo,
    next: approval.listId ? 'delivery_build' : 'create_delivery_list', deliveryList } };
}
