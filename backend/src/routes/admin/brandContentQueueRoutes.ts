import type { Request } from 'express';
import { requireAdmin } from '../../middlewares/authMiddleware';
import { makeQueueRouter, type QueueAccess } from '../brandContentQueueRouter';
import { makeIdeasRouter } from '../brandContentIdeasRouter';
import { makeVideosRouter } from '../brandContentVideosRouter';
import { makeTranscriptsRouter } from '../brandContentTranscriptsRouter';
import { makeClipsRouter } from '../brandContentClipsRouter';
import { makeBriefsRouter } from '../brandContentBriefsRouter';
import { makeProducerRouter } from '../brandContentProducerRouter';
import { makeLinksRouter } from '../brandContentLinksRouter';
import { makeResultsRouter } from '../brandContentResultsRouter';
import { crossPostMaster } from '../../services/brandContent/crossPost';
import { isProgramProducer } from '../../services/brandContent/producerRule';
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
 *  3. never a producer of the brand (BE6.2): a producer is refused first, whatever else would let them in.
 */
import { isProgramApprover, type AdminPayload } from '../../services/brandContent/approverRule';

export { isProgramApprover }; // moved to services/brandContent/approverRule.ts (BE4.1); re-exported for existing importers

export function adminQueueAccess(permitted: PermissionCheck = defaultPermission): QueueAccess {
  return {
    async actorFor(req: Request, program) {
      const admin: AdminPayload = (req as Request & { admin?: AdminPayload }).admin ?? {};
      if (isProgramProducer(admin.sub, program)) return null; // BE6.2: producers never approve or publish
      if (!(await permitted(admin, program))) return null;
      if (!isProgramApprover(admin, program)) return null;
      return { adminId: admin.sub ?? null, email: admin.email ?? null };
    },
  };
}

export function brandContentQueueRoutes(access: QueueAccess = adminQueueAccess()) {
  const router = makeQueueRouter('/api/admin/marketing/brand-content/queue', requireAdmin, access, 'admin');
  router.use(makeIdeasRouter('/api/admin/marketing/brand-content/ideas', requireAdmin, access, 'admin')); // BE3.1, same approver rule
  router.use(makeVideosRouter('/api/admin/marketing/brand-content/videos', requireAdmin, access, 'admin')); // BE5.1, same approver rule
  router.use(makeTranscriptsRouter('/api/admin/marketing/brand-content/videos', requireAdmin, access, 'admin')); // BE5.2
  router.use(makeClipsRouter('/api/admin/marketing/brand-content/videos', requireAdmin, access, 'admin')); // BE5.3
  router.use(makeBriefsRouter('/api/admin/marketing/brand-content/briefs', requireAdmin, access, 'admin')); // BE6.1
  router.use(makeLinksRouter('/api/admin/marketing/brand-content/links', requireAdmin, access)); // BE7.1, same approver rule
  router.use(makeResultsRouter('/api/admin/marketing/brand-content/results', requireAdmin, access, 'admin')); // BE7.3, same approver rule
  router.use(makeProducerRouter('/api/admin/marketing/brand-content/producer', requireAdmin, { crossPost: (b, id) => crossPostMaster(b, id) })); // BE6.2, producers or the approver; BE6.3 cross-post
  return router;
}
