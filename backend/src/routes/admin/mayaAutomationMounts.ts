import { Router } from 'express';
import mayaGoLiveRoutes from './mayaGoLiveRoutes';
import mayaAutoApproveRoutes from './mayaAutoApproveRoutes';

/**
 * Maya's go-live console and Explorer auto-approval, mounted together at the position
 * `adminRoutes.ts` already gave the go-live routes (below `mgmtSectionGate`).
 *
 * A module of its own because `adminRoutes.ts` is over the 500-line ceiling, and the rule is that
 * the next change to an oversize file does not grow it. This swaps one import there for this one.
 * Order inside is the order the routes were mounted in before: go-live first.
 */
const router = Router();
router.use(mayaGoLiveRoutes);
router.use(mayaAutoApproveRoutes);

export default router;
