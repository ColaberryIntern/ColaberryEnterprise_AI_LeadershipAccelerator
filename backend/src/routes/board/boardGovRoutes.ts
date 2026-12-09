import { Router, type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import { requireGovProjectAccess } from '../../middlewares/govProjectAccess';
import { govContractsFor } from '../../services/board/boardGovService';
import { assignedGovProjects } from '../../services/board/govAssigned';
import { needsFor, resolveAs, storyProjectsFor, viewerOpts } from '../../services/board/boardGovWork';
import { loadStories, myRepos, storyPrompt } from '../../services/board/boardStories';
import { logFailure, sendValidated } from '../campusRoutes';
import { fail, requireGovDecider, requireGovTeam } from './boardRouteKit';
import { BidRubricIn, RubricOut, rubricProblems } from '../../services/board/bidRubric';
import { DecisionOut } from './boardSchemas';
import { viewedAs } from './boardGovProjectRoutes';

/**
 * Gov Contracts on the Tab Board (TB1.3, CC-20261130-u0st). Behind the board sign-in.
 *
 *   GET  /api/board/gov/work                              my contracts: R0/R1 stories (one is my turn, each with a Claude
 *                                                         Code prompt) and how many needs are open for me
 *   GET  /api/board/gov/:projectId/brief?view=package     GP5: the contract's Package Brief page (boardGovPagesRoutes)
 *   GET  /api/board/gov/:projectId/brief                  the contract's live proposal dashboard (boardGovBrief): stage,
 *                                                         waiting on, next steps, days left, open needs, readiness, stories
 *   POST /api/board/gov/:projectId/ticket                 gov team: the contract's own shared Basecamp list + to-do (govTicket),
 *                                                         opened on the first click, the stored one after that
 *   GET  /api/board/gov/:projectId/needs                  the needs I may see (intern: no pricing, no approvals); ?as=<role> = that view
 *   POST /api/board/gov/:projectId/needs/:key/resolve     answer one (intern: only a key in my list; facts go PENDING)
 *   GET  /api/board/gov/:projectId/collection-form        Sharath's collection form (HTML draft) from MY visible needs
 *   POST /api/board/gov/:projectId/collection-form        the filled form's answers, each through resolveProjectNeed
 *
 * Gate for every :projectId route (reproduces today's): a member runs the REAL requireGovProjectAccess('project.read')
 * as themselves (it reads req.admin.email, like the admin controllers); an approver passes as the admin twin does with
 * requireSection('gov_contracts'). Anyone else is a 404 before anything is read.
 */
const router = Router();
const ProjectId = z.string().uuid();
const Key = z.string().min(1).max(200);
const Answers = z.object({ answers: z.array(z.object({ key: Key, submission: z.record(z.string(), z.unknown()) }).strict()).min(1).max(100) }).strict();

const realGovAccess = requireGovProjectAccess('project.read');

/** Member (through the real middleware, as themselves), approver or gov team. Everyone else: 404, nothing read. */
export function requireGovProject(req: Request, res: Response, next: NextFunction): void {
  const who = req.board!;
  if (!ProjectId.safeParse(req.params.projectId).success) { res.status(404).json({ error: 'Not found' }); return; }
  if (who.isApprover || who.govTeam) { next(); return; } // v1.40.0: the gov team sees every contract's Brief
  if (!who.govProjects.includes(String(req.params.projectId))) { res.status(404).json({ error: 'Not found' }); return; }
  (req as unknown as { admin: { email: string } }).admin = { email: who.email };
  void realGovAccess(req as never, res, next);
}

const Story = z.object({ id: z.string(), projectId: z.string(), storyId: z.string().nullable(), title: z.string(), status: z.string(),
  position: z.number(), verified: z.boolean(), verifiedAt: z.string().nullable(), dueOn: z.string().nullable(), blockedBy: z.array(z.string()),
  release: z.string().nullable(), isTurn: z.boolean(), prompt: z.string() }).strict();
const WorkOut = z.object({ contracts: z.array(z.object({ deliveryProjectId: z.string(), title: z.string(), closeDate: z.string().nullable(),
  daysLeft: z.number().nullable(), openNeeds: z.number().nullable(), stories: z.array(Story) }).strict()) }).strict();

router.get('/api/board/gov/work', async (req, res) => {
  try {
    const who = req.board!;
    // SW5.5: only contracts this person is ASSIGNED to (a working role), not every one they can see as a reviewer
    const assigned = new Set(await assignedGovProjects(who.email, who.govProjects));
    const { withoutRetired, sqlRetiredIds } = await import('../../services/board/govRetired'); // GP5: a retired contract leaves Work
    const lines = await withoutRetired((await govContractsFor(who)).contracts.filter((c) => c.deliveryProjectId && assigned.has(c.deliveryProjectId)),
      (c) => c.deliveryProjectId, (ids) => sqlRetiredIds(ids), (event, err) => logFailure(event, err, 'warn'));
    const storyProject = await storyProjectsFor(lines.map((l) => l.deliveryProjectId!));
    const [stories, repos] = await Promise.all([loadStories([...storyProject.values()]), myRepos(who.email)]); // IC1.4
    const contracts = await Promise.all(lines.map(async (l) => {
      let openNeeds: number | null = null;
      try { openNeeds = (await needsFor(who, l.deliveryProjectId!)).needs.length; } catch (err) {
        logFailure('board_gov_needs_count_failed', err); // the contract still shows; its count reads "?" on the board
      }
      const sp = storyProject.get(l.deliveryProjectId!);
      return {
        deliveryProjectId: l.deliveryProjectId!, title: l.title, closeDate: l.closeDate, daysLeft: l.daysLeft, openNeeds,
        stories: (sp ? stories.get(sp) ?? [] : []).map((s) => ({ ...s, prompt: storyPrompt(s, { program: 'gov', projectLabel: l.title, repos }) })),
      };
    }));
    sendValidated(res, WorkOut, { contracts }, 'board_gov_work');
  } catch (err) { fail(res, err, 'board_gov_work_failed'); }
});

const BriefNeed = z.object({ key: z.string(), ask: z.string(), kind: z.string(), blocking: z.string() }).strict();
const BriefOut = z.object({ projectId: z.string(), title: z.string(), agency: z.string().nullable(), stage: z.string(), stageLabel: z.string(),
  closeDate: z.string().nullable(), daysLeft: z.number().nullable(), priority: z.boolean(), interns: z.array(z.string()), waitingOn: z.string(),
  nextSteps: z.array(z.string()), needs: z.array(BriefNeed).nullable(),
  readiness: z.object({ pct: z.number(), passing: z.number(), total: z.number() }).strict().nullable(),
  stories: z.object({ total: z.number(), verified: z.number(), turn: z.string().nullable() }).strict().nullable(),
  ticketUrl: z.string().nullable(), decision: DecisionOut.optional(),
  deciding: z.boolean().optional(), rubric: RubricOut.nullable().optional() }).strict();

router.get('/api/board/gov/:projectId/brief', requireGovProject, async (req, res) => {
  // GP5: ?view=package is the contract's Package Brief page (the card's one Brief, and what Post Brief posts).
  if (req.query.view === 'package') { await (await import('./boardGovPagesRoutes')).sendPackageBrief(String(req.params.projectId), res); return; }
  try {
    // 2026-12-02: ?view=team is the Brief as the contract's Basecamp list may show it (the board posts it there; interns follow).
    const brief = req.query.view === 'team'
      ? await (await import('../../services/board/boardBriefTicket')).loadTeamGovBrief(String(req.params.projectId))
      : await (await import('../../services/board/boardGovBrief')).loadGovBrief(req.board!, String(req.params.projectId));
    if (!brief) { res.status(404).json({ error: 'Not found' }); return; }
    sendValidated(res, BriefOut, brief, 'board_gov_brief');
  } catch (err) { fail(res, err, 'board_gov_brief_failed'); }
});

/** True when :projectId is a live contract this person's board shows (the same list the queue and the Brief read). */
async function isLiveContract(req: Request, projectId: string): Promise<boolean> {
  return (await govContractsFor(req.board!)).contracts.some((c) => c.deliveryProjectId === projectId);
}

/**
 * POST /api/board/gov/:projectId/rubric (2026-12-03, Ali: contracts still being decided get the rubric Brief too). The gov team.
 * Body: the rubric (services/board/bidRubric BidRubricIn, strict), written by the contract's Claude tab from the solicitation.
 * Stored under the contract's own key; a newer one replaces it. Shown only to the gov team, never posted to the intern list.
 *   200 { saved: true, writtenAt }   400 { error, problems[] }   404 not a live contract   500 logged
 */
router.post('/api/board/gov/:projectId/rubric', requireGovTeam, async (req, res) => {
  const id = ProjectId.safeParse(req.params.projectId);
  if (!id.success) { res.status(404).json({ error: 'Not found' }); return; }
  const body = BidRubricIn.safeParse(req.body ?? {});
  if (!body.success) { res.status(400).json({ error: 'The rubric is not in the expected shape.', error_class: 'ValidationError', problems: rubricProblems(body.error) }); return; }
  try {
    if (!(await isLiveContract(req, id.data))) { res.status(404).json({ error: 'That is not a live gov contract.' }); return; }
    const { saveRubric, contractRubricKey } = await import('../../services/board/bidRubric');
    res.json({ saved: true, writtenAt: await saveRubric(contractRubricKey(id.data), body.data, req.board!.email) });
  } catch (err) { fail(res, err, 'board_gov_rubric_failed'); }
});

/**
 * POST /api/board/gov/:projectId/decision (2026-12-03, Ali: "These aren't in build - We are still trying to decide on them").
 * GV1.4: the gov decider only (GOV_DECIDERS, default Ali; Kes left out for now). Body { decision: 'bid' | 'deciding' }: 'bid' = "We're bidding" (the Brief then shows the proposal as
 * now); 'deciding' undoes it. Idempotent: deciding twice changes nothing.
 *   200 { deciding }   400 bad body   404 not a live contract   500 logged
 */
/*
 * CC-20261203-462d (Ali: "create a cancel pathway ... Also stand the intern down"): { decision: 'pass', reason } = "Not bidding".
 * It records no-bid, stands the intern down and closes the contract's Basecamp to-do (services/board/boardGovPass.ts). It does
 * NOT require the contract to still be live, so a call that left steps in `notDone` can simply be repeated; boardGovPass 404s
 * anything that is not a gov contract's delivery project.
 *   200 { passed: true, already, internsStoodDown, ticket: 'completed'|'none'|'failed', notDone[] }   409 no platform identity
 */
const DecisionBody = z.union([
  z.object({ decision: z.enum(['bid', 'deciding']) }).strict(),
  z.object({ decision: z.literal('pass'), reason: z.string().trim().min(1).max(1000) }).strict(),
]);
const PassOut = z.object({ passed: z.literal(true), already: z.boolean(), internsStoodDown: z.number(),
  ticket: z.enum(['completed', 'none', 'failed']), notDone: z.array(z.string()) }).strict();
router.post('/api/board/gov/:projectId/decision', requireGovDecider, async (req, res) => {
  const id = ProjectId.safeParse(req.params.projectId);
  if (!id.success) { res.status(404).json({ error: 'Not found' }); return; }
  const body = DecisionBody.safeParse(req.body ?? {});
  if (!body.success) { res.status(400).json({ error: "Send { decision: 'bid' | 'deciding' } or { decision: 'pass', reason }.", error_class: 'ValidationError' }); return; }
  const data = body.data;
  if (data.decision === 'pass') {
    try {
      const { passGovContract } = await import('../../services/board/boardGovPass');
      const out = await passGovContract(id.data, req.board!.email, data.reason);
      if (out.kind === 'not_found') { res.status(404).json({ error: 'That is not a gov contract.', error_class: 'NotFound' }); return; }
      if (out.kind === 'no_identity') { res.status(409).json({ error: 'Your email has no platform identity, so the no-bid cannot be recorded in your name.', error_class: 'ContractViolation' }); return; }
      sendValidated(res, PassOut, { passed: true, already: out.already, internsStoodDown: out.internsStoodDown, ticket: out.ticket, notDone: out.notDone }, 'board_gov_pass');
    } catch (err) { fail(res, err, 'board_gov_pass_failed'); }
    return;
  }
  try {
    if (!(await isLiveContract(req, id.data))) { res.status(404).json({ error: 'That is not a live gov contract.' }); return; }
    const { setGovDecision } = await import('../../services/board/boardGovDecision');
    await setGovDecision(id.data, data.decision, req.board!.email);
    res.json({ deciding: data.decision === 'deciding' });
  } catch (err) { fail(res, err, 'board_gov_decision_failed'); }
});

/**
 * POST /api/board/gov/:projectId/ticket (T007). The gov team (Ali, Ram, Kes, the gov lead; 403 otherwise, from requireGovTeam): one shared list for all.
 *   201 { url, already_open: false, follower, missing }   200 { url, already_open: true, follower: null, missing: [] }
 *   404 bad id / not a live contract   502 Basecamp did not take it   500 logged
 */
const GovTicketOut = z.object({ url: z.string(), already_open: z.boolean(), follower: z.boolean().nullable(), missing: z.array(z.string()) }).strict();
router.post('/api/board/gov/:projectId/ticket', requireGovTeam, async (req, res) => {
  const id = ProjectId.safeParse(req.params.projectId);
  if (!id.success) { res.status(404).json({ error: 'Not found' }); return; }
  try {
    const { ensureGovTicket } = await import('../../services/board/govTicket');
    const out = await ensureGovTicket(req.board!, id.data);
    if (out.kind === 'opened' || out.kind === 'exists') {
      res.status(out.kind === 'opened' ? 201 : 200);
      sendValidated(res, GovTicketOut, { url: out.url, already_open: out.kind === 'exists', follower: out.follower, missing: out.missing }, 'board_gov_ticket');
      return;
    }
    const status = out.kind === 'failed' ? 502 : 404;
    res.status(status).json({ error: 'message' in out ? out.message : 'Not found', error_class: out.kind === 'failed' ? 'UpstreamUnavailable' : 'NotFound' });
  } catch (err) { fail(res, err, 'board_gov_ticket_failed'); }
});

// GP2c: under View as (?as=<role>, anything but 'owner'), the needs are the viewed role's: no pricing, no approvals. It never widens.
router.get('/api/board/gov/:projectId/needs', requireGovProject, async (req, res) => {
  try { res.json(await needsFor(viewedAs(req), String(req.params.projectId))); } catch (err) { fail(res, err, 'board_gov_needs_failed'); }
});

router.post('/api/board/gov/:projectId/needs/:key/resolve', requireGovProject, async (req, res) => {
  const key = Key.safeParse(req.params.key);
  if (!key.success) { res.status(400).json({ error: 'Which need?', error_class: 'ValidationError' }); return; }
  try {
    const out = await resolveAs(req.board!, String(req.params.projectId), key.data, req.body);
    res.status(out.status).json(out.body);
  } catch (err) { fail(res, err, 'board_gov_resolve_failed'); }
});

router.get('/api/board/gov/:projectId/collection-form', requireGovProject, async (req, res) => {
  try {
    const { renderCollectionFormHtml } = await import('../../services/factory/proposal/collectionForm');
    const { needs } = await needsFor(req.board!, String(req.params.projectId));
    res.json({ html: renderCollectionFormHtml(needs), needCount: needs.length, viewer: viewerOpts(req.board!) });
  } catch (err) { fail(res, err, 'board_gov_form_failed'); }
});

router.post('/api/board/gov/:projectId/collection-form', requireGovProject, async (req, res) => {
  const b = Answers.safeParse(req.body);
  if (!b.success) { res.status(400).json({ error: 'Send answers as [{ key, submission }].', error_class: 'ValidationError' }); return; }
  try {
    // Each answer goes through the same rule as a single resolve, so the form can never reach a need the list hides.
    const results: Array<{ key: string; status: number }> = [];
    // Like ingestCollectionAnswers: a bad answer never aborts the rest; each resolve is idempotent, so a re-send is safe.
    for (const a of b.data.answers) {
      try {
        const out = await resolveAs(req.board!, String(req.params.projectId), a.key, a.submission);
        results.push({ key: a.key, status: out.status });
      } catch (err) { logFailure('board_gov_form_answer_failed', err); results.push({ key: a.key, status: 500 }); }
    }
    const resolved = results.filter((r) => r.status >= 200 && r.status < 300).length;
    res.json({ total: results.length, resolved, failed: results.length - resolved, results });
  } catch (err) { fail(res, err, 'board_gov_form_ingest_failed'); }
});

export default router;
