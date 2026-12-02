import { Router, type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import { requireGovProjectAccess } from '../../middlewares/govProjectAccess';
import { govContractsFor } from '../../services/board/boardGovService';
import { needsFor, resolveAs, storyProjectsFor, viewerOpts } from '../../services/board/boardGovWork';
import { loadStories, storyPrompt } from '../../services/board/boardStories';
import { logFailure, sendValidated } from '../campusRoutes';
import { fail } from './boardRouteKit';

/**
 * Gov Contracts on the Tab Board (TB1.3, CC-20261130-u0st). Behind the board sign-in.
 *
 *   GET  /api/board/gov/work                              my contracts: R0/R1 stories (one is my turn, each with a Claude
 *                                                         Code prompt) and how many needs are open for me
 *   GET  /api/board/gov/:projectId/brief                  the contract's live proposal dashboard (boardGovBrief): stage,
 *                                                         waiting on, next steps, days left, open needs, readiness, stories
 *   GET  /api/board/gov/:projectId/needs                  the needs I may see (intern: no pricing, no approvals)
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

/** Member (through the real middleware, as themselves) or approver. Everyone else: 404, nothing read. */
export function requireGovProject(req: Request, res: Response, next: NextFunction): void {
  const who = req.board!;
  if (!ProjectId.safeParse(req.params.projectId).success) { res.status(404).json({ error: 'Not found' }); return; }
  if (who.isApprover) { next(); return; }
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
    const lines = (await govContractsFor(who)).contracts.filter((c) => c.deliveryProjectId && who.govProjects.includes(c.deliveryProjectId));
    const storyProject = await storyProjectsFor(lines.map((l) => l.deliveryProjectId!));
    const stories = await loadStories([...storyProject.values()]);
    const contracts = await Promise.all(lines.map(async (l) => {
      let openNeeds: number | null = null;
      try { openNeeds = (await needsFor(who, l.deliveryProjectId!)).needs.length; } catch (err) {
        logFailure('board_gov_needs_count_failed', err); // the contract still shows; its count reads "?" on the board
      }
      const sp = storyProject.get(l.deliveryProjectId!);
      return {
        deliveryProjectId: l.deliveryProjectId!, title: l.title, closeDate: l.closeDate, daysLeft: l.daysLeft, openNeeds,
        stories: (sp ? stories.get(sp) ?? [] : []).map((s) => ({ ...s, prompt: storyPrompt(s, { program: 'gov', projectLabel: l.title }) })),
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
  ticketUrl: z.string().nullable() }).strict();

router.get('/api/board/gov/:projectId/brief', requireGovProject, async (req, res) => {
  try {
    const { loadGovBrief } = await import('../../services/board/boardGovBrief');
    const brief = await loadGovBrief(req.board!, String(req.params.projectId));
    if (!brief) { res.status(404).json({ error: 'Not found' }); return; }
    sendValidated(res, BriefOut, brief, 'board_gov_brief');
  } catch (err) { fail(res, err, 'board_gov_brief_failed'); }
});

router.get('/api/board/gov/:projectId/needs', requireGovProject, async (req, res) => {
  try { res.json(await needsFor(req.board!, String(req.params.projectId))); } catch (err) { fail(res, err, 'board_gov_needs_failed'); }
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
