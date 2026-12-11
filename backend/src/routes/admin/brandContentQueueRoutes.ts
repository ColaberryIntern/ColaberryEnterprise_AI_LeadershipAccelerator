import type { Request } from 'express';
import { isCoryAuthorizedIdentity, requireAdmin } from '../../middlewares/authMiddleware';
import type { ProgramView } from '../../services/brandContent/programStore';
import { makeQueueRouter, type QueueAccess } from '../brandContentQueueRouter';
import { makeIdeasRouter } from '../brandContentIdeasRouter';
import { defaultPermission, type PermissionCheck } from './brandContentProgramRoutes';

/**
 * The approval queue for the web page (BE2.1): /api/admin/marketing/brand-content/queue, behind
 * requireAdmin. Two checks, both required:
 *  1. permitted on the brand, by the same rule as the Content program tab (Ali or a super_admin,
 *     or a brand admin with brand.write on this brand);
 *  2. the brand's approver (BE2.6 pre-deploy audit): the program's approver_admin_id, or Ali when
 *     none is set. This is the board route's rule too, so a super_admin or brand editor can open the
 *     Content program tab but can never read or decide the approval queue: the requirement is that
 *     Ali (or the approver he names) approves every post, not anyone who can edit the brand.
 * The admin's own id is the actor on every decision.
 */
type AdminPayload = { sub?: string; email?: string; role?: string };

/** The brand's approver: approver_admin_id when set (matched on the admin id), otherwise Ali. */
export function isProgramApprover(admin: AdminPayload, program: Pick<ProgramView, 'fields'>): boolean {
  const approverId = (program.fields.approver_admin_id as string | null | undefined) ?? null;
  if (approverId) return !!admin.sub && admin.sub === approverId;
  return isCoryAuthorizedIdentity({ email: admin.email?.toLowerCase() }); // email case never decides access
}

export function adminQueueAccess(permitted: PermissionCheck = defaultPermission): QueueAccess {
  return {
    async actorFor(req: Request, program) {
      const admin: AdminPayload = (req as Request & { admin?: AdminPayload }).admin ?? {};
      if (!(await permitted(admin, program))) return null;
      if (!isProgramApprover(admin, program)) return null;
      return { adminId: admin.sub ?? null, email: admin.email ?? null };
    },
  };
}

export function brandContentQueueRoutes(access: QueueAccess = adminQueueAccess()) {
  const router = makeQueueRouter('/api/admin/marketing/brand-content/queue', requireAdmin, access, 'admin');
  router.use(makeIdeasRouter('/api/admin/marketing/brand-content/ideas', requireAdmin, access, 'admin')); // BE3.1, same approver rule
  return router;
}
