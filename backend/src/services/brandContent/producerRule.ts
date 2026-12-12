/**
 * Who produces a brand's videos (BE6.2, BCE-40). Pure.
 *
 * A producer is an admin whose id is in the program's producer_admin_ids. Producers see the brand's video briefs and
 * deliver the finished master against a brief. They never approve and never publish: every approve, script approval
 * and publish path refuses an admin who is a producer of that brand, even if some other rule would have let them in.
 * That is why the producer check is a DENY that runs before the approver check, not just "not the approver".
 *
 * The program edit keeps the two roles apart as well: the approver can never be on the producer list
 * (roleConflict below), so no one can hold both.
 */
import type { ProgramView } from './programStore';

export const PRODUCERS_MAX = 10;

export const producerIdsOf = (program: Pick<ProgramView, 'fields'>): string[] => {
  const raw = program.fields.producer_admin_ids;
  return Array.isArray(raw) ? raw.filter((v): v is string => typeof v === 'string') : [];
};

/** True when this admin id is a producer of the brand. No id, never a producer. */
export function isProgramProducer(adminId: string | null | undefined, program: Pick<ProgramView, 'fields'>): boolean {
  if (!adminId) return false;
  return producerIdsOf(program).includes(adminId);
}

/**
 * The reason a producer list and an approver cannot stand together, or null when they can. `editorId` is the admin
 * making the edit: Ali (who approves when no approver is set) or the approver must not list themselves either, or
 * they would lock themselves out of approving.
 */
export function roleConflict(producers: readonly string[], approverId: string | null, editorId: string | null): string | null {
  if (approverId && producers.includes(approverId)) return 'The approver cannot also be a producer: producers never approve.';
  if (editorId && producers.includes(editorId)) return 'You cannot list yourself as a producer: producers never approve.';
  return null;
}
