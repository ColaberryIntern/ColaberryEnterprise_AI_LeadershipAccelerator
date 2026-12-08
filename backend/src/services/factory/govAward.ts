/**
 * govAward (GV3.4, "Won: Ali approves the contract, the project becomes a delivery build"): PURE rules. No I/O here;
 * govAwardStore.ts persists, govAwardDeliveryList.ts writes Basecamp, govAwardService.ts runs the flow.
 *
 * Design (SYNAPSE_GOV_PROCESS_BEFORE_AFTER, approved by Ali 2026-12-08), decision 4 (M0: A) and "The whole contract, start
 * to finish": Submitted -> Result -> Won: Ali approves the contract -> delivery build. Lost and Pass close with the reason.
 *
 *   result   who records it                         what it allows next
 *   won      the assigned intern, Sharath or Ali    Ali approves the award (only Ali; GOV_DECIDERS)
 *   lost     the same, with a reason                nothing: the contract is closed with the reason
 *   pass     the same, with a reason                nothing: the contract is closed with the reason
 *
 * A result is recorded ONCE per contract: the same result again returns the first record; a different one is refused.
 * On Ali's approval the SAME delivery project moves to `building` (from discovery, contracting, architecture or design;
 * already building is left as is; review, operating or closed is refused, never moved backwards), then the delivery
 * build list is opened in Basecamp. Won without the approval never starts delivery.
 */
import { z } from 'zod';
import { govEventMarker } from './govBasecamp';

export const GOV_RESULTS = ['won', 'lost', 'pass'] as const;
export type GovResult = (typeof GOV_RESULTS)[number];

export const REASON_MAX = 1000;

/** The record-result body. A reason is required for lost and pass (it is what closes the contract). */
export const RecordResultBody = z.object({
  result: z.enum(GOV_RESULTS),
  reason: z.string().trim().max(REASON_MAX).optional(),
}).strict().superRefine((b, ctx) => {
  if (b.result !== 'won' && !b.reason) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['reason'], message: `A reason is required for ${b.result}.` });
});
export type RecordResultInput = z.infer<typeof RecordResultBody>;

export interface ResultRecord {
  id: string; projectId: string; result: GovResult; reason: string | null; recordedBy: string; recordedAt: string;
}
export interface ApprovalRecord {
  id: string; projectId: string; approvedBy: string; approvedAt: string; statusFrom: string; listId: string | null; listUrl: string | null;
}

export type RecordDecision = { kind: 'create' } | { kind: 'same'; record: ResultRecord } | { kind: 'conflict'; record: ResultRecord };

/** Pure. Recording a result again: the same result is the first record (200); a different one is a conflict (409). */
export function decideRecord(existing: ResultRecord | null, result: GovResult): RecordDecision {
  if (!existing) return { kind: 'create' };
  return existing.result === result ? { kind: 'same', record: existing } : { kind: 'conflict', record: existing };
}

/** The delivery_projects statuses before a build: approval moves these to `building`. */
export const MOVABLE_TO_BUILDING: readonly string[] = ['discovery', 'contracting', 'architecture', 'design'];
export type MoveDecision = 'move' | 'already' | 'refuse';

/** Pure. Whether approval may move the project to building. Never backwards (review, operating, closed) or unknown. */
export function decideMove(status: string): MoveDecision {
  if (status === 'building') return 'already';
  return MOVABLE_TO_BUILDING.includes(status) ? 'move' : 'refuse';
}

export type NextStep = 'record_result' | 'ali_approves' | 'create_delivery_list' | 'delivery_build' | 'closed';

/** Pure. Result in, the one allowed next step out. */
export function allowedNext(result: GovResult): Extract<NextStep, 'ali_approves' | 'closed'> {
  return result === 'won' ? 'ali_approves' : 'closed';
}

/** Pure. Where the contract stands: no result, waiting on Ali, list still to open, delivery build, or closed. */
export function nextStep(result: ResultRecord | null, approval: ApprovalRecord | null): NextStep {
  if (!result) return 'record_result';
  if (result.result !== 'won') return 'closed';
  if (!approval) return 'ali_approves';
  return approval.listId ? 'delivery_build' : 'create_delivery_list';
}

const norm = (e: string): string => String(e ?? '').trim().toLowerCase();

/** Pure. Who may record a result: the gov decider (Ali), the gov lead (Sharath) or an intern assigned to the contract. */
export function canRecordResult(who: { email: string; assigned: boolean }, deciders: readonly string[], lead: string): boolean {
  const e = norm(who.email);
  return Boolean(e) && (deciders.map(norm).includes(e) || e === norm(lead) || who.assigned);
}

/** Pure. Only a gov decider approves an award. */
export function canApproveAward(email: string, deciders: readonly string[]): boolean {
  const e = norm(email);
  return Boolean(e) && deciders.map(norm).includes(e);
}

export const DELIVERY_LIST_KEY = 'delivery_list';

/** Pure. The marker in the delivery list's description: finds a list a timed-out create already made. */
export function deliveryListMarker(projectId: string): string { return govEventMarker(projectId, DELIVERY_LIST_KEY); }

/** Pure. "Delivery: <contract>", kept short like the proposal list ("Gov: <contract>"). */
export function deliveryListName(title: string): string {
  const t = String(title ?? '').replace(/\s+/g, ' ').trim() || 'gov contract';
  return `Delivery: ${t.length > 120 ? `${t.slice(0, 119)}…` : t}`;
}

const esc = (s: string): string => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** Pure. The list's description: what it is for, then the marker (visible text; Basecamp drops HTML comments). */
export function deliveryListDescription(title: string, projectId: string): string {
  return [
    `<p>The delivery build for the gov contract "${esc(title)}", opened when Ali approved the award. The proposal work stays on the contract's own list.</p>`,
    `<p><em>ref ${esc(deliveryListMarker(projectId))}</em></p>`,
  ].join('');
}

/** Pure. The note on the approval comment on the gov ticket: the list link (no amounts, interns follow the ticket). */
export function approvalNote(listUrl: string): string { return `Delivery build list: ${listUrl}`.slice(0, 300); }

/** Pure. The approver's display name for the ticket comment. */
export function approverName(email: string, name: string | null | undefined): string {
  const n = String(name ?? '').trim();
  return (n || String(email).split('@')[0] || 'Ali').slice(0, 120);
}
