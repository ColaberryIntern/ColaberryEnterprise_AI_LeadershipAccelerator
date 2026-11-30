/**
 * Commercialization Command Center routes (/admin/commercialization). Admin-gated. Backs
 * C8.1's board design; see commercializationTiles.ts for why each tile reports what it does.
 *
 * Mostly reads, and TWO writes, both of which record what something is worth: the government
 * bid price (R16) and the enterprise deal value (R23 Phase 3). This header said "read-only"
 * until 2026-11-21, which stopped being true when the first of those landed - worth correcting
 * rather than leaving, because "read-only" is exactly the sort of claim someone relies on when
 * deciding how carefully to read the rest of the file.
 *
 * The section gate for this prefix is declared in mgmtSectionGate.ts PATH_SECTION as
 * 'revenue'. That gate is deny-by-default for scoped roles, so an unmapped prefix here
 * would 403 a revenue identity with nothing explaining why.
 */
import { Router } from 'express';
import { requireAdmin } from '../../middlewares/authMiddleware';
import {
  handleGetCommercializationBoard,
  handleGetDayNinetyReport,
  handleGetFunnelSnapshot,
  handleGetHypothesisHealth,
  handleGetLivePopulation,
} from '../../controllers/commercializationController';
import {
  handleGetChannelTruth,
  handleGetRevenueRoomBoard,
  handleGetRevenueRoomDrilldown,
} from '../../controllers/revenueRoomController';
import {
  handleAskInitiative,
  handleGetAskHistory,
} from '../../controllers/revenueAskController';
import {
  handleAssignCounterparty,
  handleGetEmailEvidence,
  handleRemoveCounterparty,
  handleRunEmailIngestion,
  handleUnlinkEvidence,
} from '../../controllers/emailEvidenceController';
// R28. The cost panel carries individual compensation, so requireAdmin is only the OUTER
// gate here: the controller resolves a three-tier rule on top of it and shapes the response
// to the caller. See costPanelAccess.ts for why that cannot be a role check.
import {
  handleGetCostPanel,
  handleSetCostAssumption,
  handleSetCostPerson,
} from '../../controllers/costPanelController';
// R5. The evidence ingestion: what the linker has done, which Basecamp containers are
// declared as belonging to which initiative, and which large ones nobody has declared.
import {
  handleAssignContainer,
  handleGetEvidenceIngestion,
  handleRemoveAssignment,
  handleRunEvidenceIngestion,
} from '../../controllers/revenueIngestionController';
import {
  handleConfirmBidValue,
  handleConfirmDealValue,
  handleGetBidValueHistory,
  handleGetDealValueHistory,
  handleGetRevenueFlowBoard,
  handleGetMembershipStageRoster,
} from '../../controllers/revenueFlowController';

const router = Router();

router.get('/api/admin/commercialization/board', requireAdmin, handleGetCommercializationBoard);

// R28 cost panel. Ali: "can only be seen by Super Admins. Taiwo can see top level costs, but
// Ram and Ali and super admins can actually drill down and adjust the numbers."
router.get('/api/admin/commercialization/cost-panel', requireAdmin, handleGetCostPanel);
router.put('/api/admin/commercialization/cost-panel/assumption', requireAdmin, handleSetCostAssumption);
router.put('/api/admin/commercialization/cost-panel/person', requireAdmin, handleSetCostPerson);
// R1 - the Revenue Room board (frontend route /admin/revenue-room). Mounted under this
// prefix rather than a new one because mgmtSectionGate.ts is deny-by-default and
// adminNav.ts carries a matching list; see revenueRoomController.ts for the full reason.
router.get('/api/admin/commercialization/revenue-room', requireAdmin, handleGetRevenueRoomBoard);
// R5 - evidence ingestion. The GET is what makes an empty timeline interrogable: it says
// whether the linker has ever completed cleanly, so "nothing is linked" stops being
// indistinguishable from "the linker has been broken since Tuesday".
router.get('/api/admin/commercialization/evidence-ingestion', requireAdmin, handleGetEvidenceIngestion);
router.post('/api/admin/commercialization/evidence-ingestion/run', requireAdmin, handleRunEvidenceIngestion);
router.put('/api/admin/commercialization/evidence-ingestion/container', requireAdmin, handleAssignContainer);
router.delete('/api/admin/commercialization/evidence-ingestion/container', requireAdmin, handleRemoveAssignment);
// R4 - the drill-down behind one card: its timeline, or (for the government card, which is
// an aggregate of many bids) the roster of bids inside it. `?bid=<delivery_project_id>`
// turns that aggregate into the one bid's own timeline. Declared AFTER the board route so
// the literal path above is never shadowed by this parameterized one.
router.get(
  '/api/admin/commercialization/revenue-room/:cardKey',
  requireAdmin,
  handleGetRevenueRoomDrilldown,
);
// R19 - the acquisition channel panel: which channels produced the members who pay, and
// what was spent to get them. A LITERAL segment under /commercialization/, deliberately not
// a child of /revenue-room/, so the parameterized `:cardKey` route above can never shadow it.
router.get('/api/admin/commercialization/channel-truth', requireAdmin, handleGetChannelTruth);
// R6 - ask one initiative a question and get an answer drawn only from its linked evidence,
// with a citation on every claim. Both paths are LITERAL segments under /commercialization/ and
// siblings of the parameterized `:cardKey` route above, which therefore cannot shadow them.
// A refusal comes back 200 with a typed outcome: the evidence not supporting an answer is a
// finding about the business, not a failed request.
router.post('/api/admin/commercialization/initiative-ask', requireAdmin, handleAskInitiative);
router.get('/api/admin/commercialization/initiative-ask/history', requireAdmin, handleGetAskHistory);
// R8 - email threads as evidence. Literal segments under /commercialization/, siblings of the
// parameterized `:cardKey` route above.
//
// THE VISIBILITY RULE THESE SERVE, stated here because the route is where someone will look:
// a linked thread carries a subject, a counterparty, a date span and a count. No body text,
// which the spine cannot store in any case. Ali's decision, 2026-11-30.
router.get('/api/admin/commercialization/email-evidence', requireAdmin, handleGetEmailEvidence);
router.post('/api/admin/commercialization/email-evidence/run', requireAdmin, handleRunEmailIngestion);
router.put('/api/admin/commercialization/email-evidence/counterparty', requireAdmin, handleAssignCounterparty);
router.delete('/api/admin/commercialization/email-evidence/counterparty', requireAdmin, handleRemoveCounterparty);
// Retract one link, any source system. R3 shipped `unlinkEvidence` with no caller, so until
// now nothing in the product could undo a wrong link - R5's 256 Basecamp links included.
router.delete('/api/admin/commercialization/evidence-link', requireAdmin, handleUnlinkEvidence);
// R16 - the Revenue Flow board: the big-picture dashboard plus the dated, classified events
// behind each number. `?window=<days>` narrows the timeline; it defaults to 180, which is
// wider than the oldest real datum production holds.
router.get('/api/admin/commercialization/revenue-flow', requireAdmin, handleGetRevenueFlowBoard);
// R26 - the named people behind one membership funnel count. Declared AFTER the bare
// revenue-flow route above and with a literal path segment, so neither can shadow the other.
router.get(
  '/api/admin/commercialization/revenue-flow/membership/stage/:stageKey/people',
  requireAdmin,
  handleGetMembershipStageRoster,
);
// R16 - the only write on this surface: record what a government bid is worth. `confirmedBy`
// comes from the session and is NOT accepted from the body; see revenueFlowController's
// header for why that is the difference between a confirmation and a string. Declared with a
// literal `bid-value` segment so it can never be shadowed by a parameterized sibling.
router.post(
  '/api/admin/commercialization/revenue-flow/bid-value',
  requireAdmin,
  handleConfirmBidValue,
);
// R16 - the price history of one bid. Separate from the drill-down because a revision is
// worth reading on its own: the first estimate against the final one is often the most
// informative line on the page.
router.get(
  '/api/admin/commercialization/revenue-flow/bid-value/:deliveryProjectId',
  requireAdmin,
  handleGetBidValueHistory,
);
// R23 Phase 3 - the enterprise equivalent, and the piece that was missing: Phase 2 shipped
// `enterprise_deal_values` and the service that guards it, but nothing in the product could
// call that service, so the enterprise stream read zero whether or not a deal had been signed.
//
// A LITERAL `deal-value` segment, deliberately distinct from `bid-value` rather than a shared
// `:kind` parameter. Two different tables, two different basis vocabularies, two different
// engagement shapes; one parameterized endpoint would have had to decide at runtime which
// table it was writing, and a money write is the last place to put that decision.
//
// `confirmedBy` comes from the session here too, and the body is a DISCRIMINATED UNION so a
// monthly retainer cannot be posted as a total contract value. See the controller's header.
router.post(
  '/api/admin/commercialization/revenue-flow/deal-value',
  requireAdmin,
  handleConfirmDealValue,
);
// R23 Phase 3 - the value history of one enterprise deal. Declared after the literal POST
// above, and parameterized on a segment that cannot collide with `bid-value`.
router.get(
  '/api/admin/commercialization/revenue-flow/deal-value/:enterpriseIntakeId',
  requireAdmin,
  handleGetDealValueHistory,
);
// C8.4's funnel snapshot had no route of its own: it was observable only indirectly,
// through the shape of the hypothesis response. R1 needs it directly for the drill-down,
// and a service that can only be read as a side effect of another endpoint is a service
// nobody can verify.
router.get('/api/admin/commercialization/funnel', requireAdmin, handleGetFunnelSnapshot);
// C8.6 - hypothesis health, computed from the C8.4 funnel.
router.get('/api/admin/commercialization/hypotheses', requireAdmin, handleGetHypothesisHealth);
// C8.10 - Colaberry Live population and delivered minutes for one month. Mounted under
// this prefix deliberately rather than under a new /api/admin/live one: the figure exists
// to make the C2.3 license break-even falsifiable, which is commercialization work, and
// the prefix is already classified in the deny-by-default section gate.
router.get('/api/admin/commercialization/live-population', requireAdmin, handleGetLivePopulation);
// C8.12 - the day-90 impact report for one sponsor or one cohort. Admin-gated rather than
// mounted on the sponsor portal: the report is assembled and reviewed internally before
// anyone sends it, and this prefix is already classified in the deny-by-default section
// gate. Exposing it directly to a sponsor token is a separate decision, not a wiring step.
router.get('/api/admin/commercialization/day-90-report', requireAdmin, handleGetDayNinetyReport);

export default router;
