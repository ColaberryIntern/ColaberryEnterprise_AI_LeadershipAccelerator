import type { Request } from 'express';
import { requireAdmin } from '../../middlewares/authMiddleware';
import { makeQueueRouter, type QueueAccess } from '../brandContentQueueRouter';
import { defaultPermission, type PermissionCheck } from './brandContentProgramRoutes';

/**
 * The approval queue for the web page (BE2.1): /api/admin/marketing/brand-content/queue, behind
 * requireAdmin, permitted by the same rule as the Content program tab (Ali or a super_admin, or a
 * brand admin with brand.write on this brand). The admin's own id is the actor on every decision.
 */
type AdminPayload = { sub?: string; email?: string; role?: string };

export function adminQueueAccess(permitted: PermissionCheck = defaultPermission): QueueAccess {
  return {
    async actorFor(req: Request, program) {
      const admin: AdminPayload = (req as Request & { admin?: AdminPayload }).admin ?? {};
      if (!(await permitted(admin, program))) return null;
      return { adminId: admin.sub ?? null, email: admin.email ?? null };
    },
  };
}

export function brandContentQueueRoutes(access: QueueAccess = adminQueueAccess()) {
  return makeQueueRouter('/api/admin/marketing/brand-content/queue', requireAdmin, access, 'admin');
}
