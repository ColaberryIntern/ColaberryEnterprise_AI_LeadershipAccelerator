import { Router } from 'express';
import { requireAgentManagerOrAdmin } from '../../middlewares/agentManagerAuthMiddleware';
import { handleGetAgentBuilderAgreements } from '../../controllers/agentBuilderAgreementsController';

// Agent workspace R4 - who builds this agent's domain, and what has been agreed with their manager.
// Read-only: no new tables, and every row comes from agent_domain_projects and
// agent_domain_change_requests, both of which already exist and already carry real rows.
//
// ## Why the MANAGER gate and not the builder gate
//
// The first push used `requireAgentManagerOrDomainBuilder`, matching the sibling reads this block
// sits beside on the Overview. `agentManagerOrDomainBuilderRoster.test.ts` failed it, which is
// exactly what that test is for: it pins the builder-readable set to four routes so that "a fifth
// route here is a decision about who may read an agent they do not manage, and it should cost a
// reviewer's attention".
//
// Argued, and the answer is that it should NOT be the fifth. This block is a manager's view by
// construction: it reports what the manager has decided and what is still waiting on a decision
// from them. The roster's own exclusion list already draws that line in the same place, keeping
// `/one-on-ones` out as "a manager's correspondence with their employee" and `/inbox` out as an
// approval queue. So the narrower gate is taken and the roster is left at four, rather than
// loosening a guard to suit a new card.
//
// The cost is that a domain builder can load the Overview (`/api/admin/agents/:id` IS on the
// builder gate) and will be refused this one call. The component renders NOTHING on a 403 rather
// than an error, because a permission boundary is not a failure and must not read like one.
//
// The intern's NAME inside the payload is gated a second time, in the controller, against the
// `internship` section: this gate authorises reading the AGENT, not reading an applicant. See the
// service header for why that split is kept.
const router = Router();

router.get('/api/admin/agents/:id/builder-agreements', requireAgentManagerOrAdmin(), handleGetAgentBuilderAgreements);

export default router;
