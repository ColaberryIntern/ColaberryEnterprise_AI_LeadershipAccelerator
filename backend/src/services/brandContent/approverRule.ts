/**
 * Who approves a brand's posts (BE2.6 pre-deploy audit): the program's approver_admin_id when set, matched on the
 * admin id, otherwise Ali. One rule, used by the queue routes (admin and board) and the email action links (BE4.1),
 * so the approval email can never be decided by anyone the tab would refuse. Moved here from the admin route file
 * (BE4.1 grade note: a business rule belongs in the services layer); the route file re-exports it.
 */
import { isCoryAuthorizedIdentity } from '../../middlewares/authMiddleware';
import type { ProgramView } from './programStore';

export type AdminPayload = { sub?: string; email?: string; role?: string };

/** The one refusal for anyone else, on the brand queue and on the shared approvals path (sharedApproval.ts). */
export const NOT_APPROVER_MESSAGE = 'Only the approver of this brand can use its queue';

/** The brand's approver: approver_admin_id when set (matched on the admin id), otherwise Ali. */
export function isProgramApprover(admin: AdminPayload, program: Pick<ProgramView, 'fields'>): boolean {
  const approverId = (program.fields.approver_admin_id as string | null | undefined) ?? null;
  if (approverId) return !!admin.sub && admin.sub === approverId;
  return isCoryAuthorizedIdentity({ email: admin.email?.toLowerCase() }); // email case never decides access
}
