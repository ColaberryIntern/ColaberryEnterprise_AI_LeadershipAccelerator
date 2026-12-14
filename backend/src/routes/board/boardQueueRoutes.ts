import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { handleDecideChangeRequest } from '../../controllers/agentChangeRequestController';
import { handleDecideToolRequest } from '../../controllers/toolRequestDecisionController';
import { loadQueue } from '../../services/board/boardQueue';
import { libraryQueueItems } from '../../services/library/libraryQueue';
import { logFailure, sendValidated } from '../campusRoutes';
import { DecisionOut, LastMessageOut } from './boardSchemas';
import { asBoardPerson, fail, requireApprover, requireGovTeam } from './boardRouteKit';
import { BidRubricIn, RubricOut, rubricProblems } from '../../services/board/bidRubric';
import { assignedGovProjects, markAssigned } from '../../services/board/govAssigned';
import { sqlNeedRows, withNeedCounts } from '../../services/board/govNeedCounts';
import { sqlProgressRows, withProgressFlags } from '../../services/board/govProgressCards';
import { govBcFeed } from '../../services/board/govBcFeed';
import { sqlRetiredIds, withoutRetired } from '../../services/board/govRetired';

/**
 * The approver's queue on the Tab Board (TB1.4, CC-20261130-u0st). Approvers only (TOOL_GRANT_APPROVERS: Ali + Kes).
 *
 *   GET  /api/board/queue                       everything waiting on an approver, stale (48 h+) first, then oldest
 *   POST /api/board/queue/tool/:id/decide       -> handleDecideToolRequest   (approve_to_build | assign_existing_tool |
 *                                                                              send_back(missing_field) | deny)
 *   POST /api/board/queue/change/:id/decide     -> handleDecideChangeRequest
 *   GET  /api/board/vetted/:id/brief            a vetted bid's decision Brief
 *   POST /api/board/vetted/:id/pass             pass on a vetted bid (team-wide, reversible hide)
 *   POST /api/board/vetted/:id/rubric           save the bid's rubric (written by its Claude tab from the solicitation)
 * Gov needs are answered at /api/board/gov/:projectId/needs/:key/resolve, which gives an approver canApprove.
 *
 * Gate: today's decide routes are requireAdmin; here it is the ONE approver list. The services keep their own rules on
 * top (a recorded human, never the requester, a locked row so a double decision is a 409), so the board adds a gate and
 * removes none.
 */
const router = Router();

// LB2.5: `library` items and their `library` field appear only with ?shares=1 (C3).
const LibraryInfo = z.object({ itemId: z.string(), type: z.enum(['skill', 'prompt']), update: z.boolean(), warnings: z.number() }).strict();
const Item = z.object({ kind: z.enum(['tool', 'change', 'gov_need', 'library']), id: z.string(), title: z.string(), from: z.string(), fromName: z.string().optional(), context: z.string(),
  waitingSince: z.string().nullable(), hoursWaiting: z.number().nullable(), stale: z.boolean(), decide: z.string(),
  lastMessage: LastMessageOut.nullable().optional(), ticketUrl: z.string().nullable().optional(), library: LibraryInfo.optional() }).strict();
// CC-20261201-4x3a: decided requests the requester answered after the decision.
const Reply = z.object({ kind: z.enum(['tool', 'change']), id: z.string(), title: z.string(), from: z.string(), fromName: z.string().optional(),
  context: z.string(), status: z.string(), repliedAt: z.string() }).strict();
// CC-20261201-4x3a: every intern request in motion or changed in 30 days, with its derived stage.
const AllItem = z.object({ kind: z.enum(['tool', 'change']), id: z.string(), title: z.string(), from: z.string(), fromName: z.string().optional(),
  context: z.string(), status: z.string(), stage: z.enum(['you', 'intern', 'build', 'closed']), requestedAt: z.string().nullable(),
  changedAt: z.string().nullable(), lastMessage: LastMessageOut.nullable(), ticketUrl: z.string().nullable().optional(),
  // CC-20261212-knae: an approved change request's one owner (the approver) and due day; null due until the sync assigns.
  owner: z.string().optional(), ownerDueOn: z.string().nullable().optional(),
  // Its Basecamp to-do is finished, so no owner or due date is shown.
  ticketDone: z.literal(true).optional() }).strict();
// 2026-12-02: one card per live gov contract (Needs you; priority at 5 days or fewer).
const GovCard = z.object({ projectId: z.string(), title: z.string(), agency: z.string().nullable(), stage: z.string(), closeDate: z.string().nullable(),
  daysLeft: z.number().nullable(), priority: z.boolean(), interns: z.array(z.string()), ticketUrl: z.string().nullable(),
  deciding: z.boolean(), bidId: z.string().nullable(), // 2026-12-03: true until Ali or Kes decides to bid (services/board/boardGovDecision)
  assignedToMe: z.boolean(), // GP1: false → the Enterprise tab's "Active projects"; true → Work, as before
  openNeeds: z.number().int().nonnegative().optional(), blockingNeeds: z.number().int().nonnegative().optional(), // GP1b: absent = not known (read failed)
  progress: z.object({ noUpdateSince: z.string().nullable(), updatesPaused: z.boolean() }).strict().optional() }).strict(); // GP4 attempt 2: absent = not known
// 2026-12-02: the morning report's vetted bids (no project yet): a card each, its tab decides whether to pursue.
const VettedCard = z.object({ id: z.string(), title: z.string(), agency: z.string().nullable(), closeDate: z.string().nullable(), daysLeft: z.number().nullable(),
  priority: z.boolean(), fitScore: z.number().nullable(), estimatedValue: z.number().nullable(), valueBasis: z.string().nullable(), category: z.string().nullable(),
  coveragePct: z.number().nullable(), reason: z.string().nullable(), quote: z.string().nullable(),
  openUrl: z.string(), sourceUrl: z.string().nullable() }).strict();
const QueueOut = z.object({ items: z.array(Item), staleCount: z.number(), replies: z.array(Reply), all: z.array(AllItem), gov: z.array(GovCard), vetted: z.array(VettedCard),
  elsewhere: z.array(z.object({ label: z.string(), url: z.string() }).strict()) }).strict();

/**
 * LB2.5 (C3): Library shares are added ONLY when the board says it shows them, with `?shares=1`, and only for the Library
 * approver (libraryQueueItems returns none for anyone else; a gov-team member who is not an approver gets the gov half
 * only, from loadQueue). Board 1.28.x to 1.40.0 never send it, so they get exactly the response main gives today.
 * v1.40.0 (main): the gov team reads the queue too.
 */
router.get('/api/board/queue', requireGovTeam, async (req, res) => {
  const shares = req.query.shares === '1';
  try {
    const out = shares ? await loadQueue(req.board!, Date.now(), (who) => libraryQueueItems(who)) : await loadQueue(req.board!);
    // GP1: one assignment read for the whole list; a failed read keeps every contract on Work (assignedToMe true) + one warn.
    // GP5: retired contracts (own head no_bid) leave Work and Active projects; a failed read filters nothing + one warn.
    const live = await withoutRetired(out.gov, (c) => c.projectId, (ids) => sqlRetiredIds(ids), (event, err) => logFailure(event, err, 'warn'));
    const assigned = await markAssigned(live, req.board!.email, (e, ids) => assignedGovProjects(e, ids), (event, err) => logFailure(event, err, 'warn'));
    // GP1b: every card's open + blocking need counts for this viewer, ONE batched read; a failed read leaves them unset + one warn.
    const counted = await withNeedCounts(assigned, req.board!, (ids) => sqlNeedRows(ids), (event, err) => logFailure(event, err, 'warn'));
    // GP4 attempt 2: the progress poster's flags on every card, ONE batched read; a failed read leaves them unset + one warn.
    const feed = govBcFeed();
    const gov = await withProgressFlags(counted, new Date(), (ids) => sqlProgressRows(ids), (event, err) => logFailure(event, err, 'warn'), (id) => feed.peekActivityAt(id));
    sendValidated(res, QueueOut, { ...out, gov }, 'board_queue');
  } catch (err) { fail(res, err, 'board_queue_failed'); }
});

/**
 * GET /api/board/vetted/:id/brief (2026-12-02): a vetted bid's Brief, everything needed to decide whether to bid
 * (services/board/boardDecisionBrief). The gov team (approvers, Ram, the gov lead). Reads saved vetting only, never calls a model.
 *   200 { ...card, decision }   404 not a vetted bid right now (approved, hidden, closed, or a bad id)   500 logged
 */
// 2026-12-03: plus the bid's rubric (services/board/bidRubric), null until its tab writes one.
const VettedBriefOut = VettedCard.extend({ decision: DecisionOut, rubric: RubricOut.nullable() }).strict();
router.get('/api/board/vetted/:id/brief', requireGovTeam, async (req, res) => {
  const id = z.string().regex(/^[A-Za-z0-9_-]{1,80}$/).safeParse(req.params.id);
  if (!id.success) { res.status(404).json({ error: 'Not found' }); return; }
  try {
    const { loadVettedBrief } = await import('../../services/board/boardDecisionBrief');
    const brief = await loadVettedBrief(id.data);
    if (!brief) { res.status(404).json({ error: 'Not found' }); return; }
    sendValidated(res, VettedBriefOut, brief, 'board_vetted_brief');
  } catch (err) { fail(res, err, 'board_vetted_brief_failed'); }
});

/**
 * POST /api/board/vetted/:id/pass (2026-12-02, Ali: "a way to delete the bid from the list if I don't want to bid on it").
 * The gov team. Body { reason?: string <= 500 }. Writes the discovery page's team-wide, reversible dismissal
 * (services/board/boardVettedPass): gone from the board, the morning email and the discovery page; Restore lives on
 * the discovery page's Hidden list.
 *   200 { passed: true }   404 not a vetted bid right now (already passed, approved, closed, or a bad id: nothing written)
 *   400 bad body   503 the gov workspace is not configured   500 logged
 */
const PassBody = z.object({ reason: z.string().max(500).optional() }).strict();
router.post('/api/board/vetted/:id/pass', requireGovTeam, async (req, res) => {
  const id = z.string().regex(/^[A-Za-z0-9_-]{1,80}$/).safeParse(req.params.id);
  if (!id.success) { res.status(404).json({ error: 'Not found' }); return; }
  const body = PassBody.safeParse(req.body ?? {});
  if (!body.success) { res.status(400).json({ error: 'Send at most a reason (500 characters).', error_class: 'ValidationError' }); return; }
  try {
    const { passVettedBid } = await import('../../services/board/boardVettedPass');
    const out = await passVettedBid(id.data, req.board!.email, body.data.reason ?? null);
    if (out === 'not_found') { res.status(404).json({ error: 'That bid is no longer on the vetted list.' }); return; }
    if (out === 'unconfigured') { res.status(503).json({ error: 'The government contracts workspace is not configured.' }); return; }
    res.json({ passed: true });
  } catch (err) { fail(res, err, 'board_vetted_pass_failed'); }
});

/**
 * POST /api/board/vetted/:id/rubric (2026-12-03, Ali: the Brief before a bid is assigned should show "a more detailed result
 * based on a rubric"). The gov team. Body: the rubric (services/board/bidRubric BidRubricIn, strict). The bid's Claude tab
 * writes it from the solicitation documents and the board sends it; a newer one replaces the old (idempotent upsert).
 *   200 { saved: true, writtenAt }   400 { error, problems[] } the shape is wrong (fixable by the tab)
 *   404 not a vetted bid right now (nothing written)   500 logged
 */
router.post('/api/board/vetted/:id/rubric', requireGovTeam, async (req, res) => {
  const id = z.string().regex(/^[A-Za-z0-9_-]{1,80}$/).safeParse(req.params.id);
  if (!id.success) { res.status(404).json({ error: 'Not found' }); return; }
  const body = BidRubricIn.safeParse(req.body ?? {});
  if (!body.success) { res.status(400).json({ error: 'The rubric is not in the expected shape.', error_class: 'ValidationError', problems: rubricProblems(body.error) }); return; }
  try {
    const { vettedBids } = await import('../../services/board/boardVettedBids');
    if (!(await vettedBids()).some((b) => b.id === id.data)) { res.status(404).json({ error: 'That bid is no longer on the vetted list.' }); return; }
    const { saveRubric } = await import('../../services/board/bidRubric');
    res.json({ saved: true, writtenAt: await saveRubric(id.data, body.data, req.board!.email) });
  } catch (err) { fail(res, err, 'board_vetted_rubric_failed'); }
});

router.post('/api/board/queue/tool/:id/decide', requireApprover, asBoardPerson(handleDecideToolRequest));
router.post('/api/board/queue/change/:id/decide', requireApprover, asBoardPerson(handleDecideChangeRequest));

/**
 * POST /api/board/queue/{tool|change}/:id/ticket (CC-20261201-4x3a, 2026-12-02). The ONE Basecamp ticket for an intern
 * request, opened the first time an approver opens the request, at ANY status: in the internship project's "Intern
 * Requests" list (Tools / Change Requests groups), assigned to the intern + the approver who opened it, the intern
 * following, a scope line first (services/board/requestTicket). Approvers only. Idempotent: the stored (or an older,
 * adopted) ticket is returned and nothing is opened twice. Nothing is posted on the request's thread: the link is served
 * as `ticketUrl` on the queue, the all-requests list and the tracker instead.
 * `.../build-ticket` is the same handler under its first name (Tab Board 1.37-1.38 call it), kept so an older board works.
 *
 *   201 { url, already_open: false, follower, missing }   200 { url, already_open: true, follower: null, missing: [] }
 *   404 unknown request / bad id   409 wrong kind   502 Basecamp did not take it   500 logged
 */
const TicketOut = z.object({ url: z.string(), already_open: z.boolean(), follower: z.boolean().nullable(), missing: z.array(z.string()) }).strict();
const requestTicket = (kind: 'tool' | 'change') => async (req: Request, res: Response) => {
  const id = z.string().uuid().safeParse(req.params.id);
  if (!id.success) { res.status(404).json({ error: 'No such request.' }); return; }
  try {
    const { ensureRequestTicket } = await import('../../services/board/requestTicket');
    const out = await ensureRequestTicket(kind, id.data, req.board!.email);
    if (out.kind === 'opened' || out.kind === 'exists') {
      res.status(out.kind === 'opened' ? 201 : 200);
      sendValidated(res, TicketOut, { url: out.url, already_open: out.kind === 'exists', follower: out.follower, missing: out.missing }, 'board_request_ticket');
      return;
    }
    const status = out.kind === 'not_found' ? 404 : out.kind === 'failed' ? 502 : 409;
    res.status(status).json({ error: 'message' in out ? out.message : 'Refused.', error_class: out.kind === 'failed' ? 'UpstreamUnavailable' : 'TicketRefused' });
  } catch (err) { fail(res, err, 'board_request_ticket_failed'); }
};
router.post('/api/board/queue/tool/:id/ticket', requireApprover, requestTicket('tool'));
router.post('/api/board/queue/change/:id/ticket', requireApprover, requestTicket('change'));
router.post('/api/board/queue/tool/:id/build-ticket', requireApprover, requestTicket('tool'));
router.post('/api/board/queue/change/:id/build-ticket', requireApprover, requestTicket('change'));

export default router;
