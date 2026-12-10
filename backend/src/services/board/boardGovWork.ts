import { Op } from 'sequelize';
import type { BoardIdentity } from './boardIdentity';

/**
 * Gov Contracts work on the Tab Board (TB1.3, CC-20261130-u0st): the SAME needs list and the SAME resolve path the portal
 * (intern) and the admin screen (approver) use today, chosen by who is signed in.
 *
 *   intern / Sharath   needsForViewer({ includePricing: false, canApprove: false }); a resolve is refused unless that key
 *                      is in their own visible list (the portal's NeedNotVisible rule), then resolveProjectNeed(canApprove
 *                      false): a fact goes to the library as PENDING for an approver.
 *   approver           the full list (the admin twin's view), resolve with canApprove true.
 * After a 200 that unblocked documents, the bounded auto-resume both existing routes fire is fired here too.
 *
 * Failure: resolveProjectNeed returns its own {status, body}; anything thrown is the caller's 500. Resume is
 * fire-and-forget exactly like the admin and portal routes (a failed resume never fails the answer).
 */
export interface NeedSubmissionIn {
  value?: string; fileRef?: string; approve?: boolean; note?: string; record?: Record<string, string>;
}

/** Pure: the submission the portal and admin routes build from a body, field for field. */
export function parseNeedSubmission(b: unknown): NeedSubmissionIn {
  const o = (b && typeof b === 'object' ? b : {}) as Record<string, unknown>;
  return {
    value: typeof o.value === 'string' ? o.value : undefined,
    fileRef: typeof o.fileRef === 'string' ? o.fileRef : undefined,
    approve: typeof o.approve === 'boolean' ? o.approve : undefined,
    note: typeof o.note === 'string' ? o.note : undefined,
    record: o.record && typeof o.record === 'object' && !Array.isArray(o.record) ? (o.record as Record<string, string>) : undefined,
  };
}

export const viewerOpts = (who: Pick<BoardIdentity, 'isApprover'>) =>
  (who.isApprover ? { includePricing: true, canApprove: true } : { includePricing: false, canApprove: false });

/** The needs this person may see on one project (already membership-checked by the route). */
export async function needsFor(who: Pick<BoardIdentity, 'isApprover'>, projectId: string) {
  const { collectProjectNeeds } = await import('../factory/proposal/collectProjectNeeds');
  const { groupNeeds, needsForViewer, withNeedScope } = await import('../factory/proposal/aggregateNeeds');
  const visible = needsForViewer(withNeedScope(await collectProjectNeeds(projectId)), viewerOpts(who));
  // GP2d: a non-approver's needs never carry money in their free text, even when the need itself is not a pricing need.
  const needs = who.isApprover ? visible : await maskNeedsMoney(visible);
  return { needs, ...groupNeeds(needs) };
}

/** GP2d: ask, why, options, suggestions and the source quote with money masked (non-approvers). */
async function maskNeedsMoney<T extends { ask: string; why: string; options?: string[]; suggestions?: string[]; source?: { quote: string } }>(needs: T[]): Promise<T[]> {
  const { maskMoney } = await import('./govPricing');
  return needs.map((n) => ({ ...n, ask: maskMoney(n.ask), why: maskMoney(n.why),
    ...(n.options ? { options: n.options.map(maskMoney) } : {}), ...(n.suggestions ? { suggestions: n.suggestions.map(maskMoney) } : {}),
    ...(n.source ? { source: { ...n.source, quote: maskMoney(n.source.quote) } } : {}) }));
}

export interface ResolveOut { status: number; body: Record<string, unknown> }

/** Resolve one need as this person, through resolveProjectNeed, with the portal's visibility rule for non-approvers. */
export async function resolveAs(who: Pick<BoardIdentity, 'isApprover' | 'email'>, projectId: string, key: string, body: unknown): Promise<ResolveOut> {
  if (!who.isApprover) {
    const { needs } = await needsFor(who, projectId);
    if (!needs.some((n) => n.key === key)) return { status: 403, body: { error: 'That need is not yours to resolve.', error_class: 'NeedNotVisible' } };
  }
  const { resolveProjectNeed } = await import('../factory/proposal/resolveProjectNeed');
  const result = await resolveProjectNeed(projectId, key, parseNeedSubmission(body), { email: who.email, canApprove: who.isApprover });
  const unblocked = (result.body as { unblocked?: unknown }).unblocked;
  if (result.status === 200 && Array.isArray(unblocked) && unblocked.length) {
    const { resumeUnblocked } = await import('../factory/proposal/resumeCycles');
    void resumeUnblocked(projectId, unblocked as string[], { identityId: null }).catch((err: unknown) => {
      console.warn(JSON.stringify({ level: 'warn', service: 'backend', event: 'board_gov_resume_failed', error_class: (err as Error)?.name ?? 'UnknownError' }));
    });
  }
  return result;
}

/** Delivery project id -> the student project its stories live in (the solution_build track), for these projects only. */
export async function storyProjectsFor(deliveryProjectIds: readonly string[]): Promise<Map<string, string>> {
  const ids = [...new Set(deliveryProjectIds.filter(Boolean))];
  const out = new Map<string, string>();
  if (!ids.length) return out;
  const { default: ContractTrack } = await import('../../models/ContractTrack');
  // `any[]`: only the two attributes selected below are read, each coerced with String().
  const rows: any[] = await ContractTrack.findAll({
    where: { delivery_project_id: { [Op.in]: ids }, track_type: 'solution_build' },
    attributes: ['delivery_project_id', 'solution_student_project_id'],
  });
  for (const r of rows) if (r.solution_student_project_id) out.set(String(r.delivery_project_id), String(r.solution_student_project_id));
  return out;
}
