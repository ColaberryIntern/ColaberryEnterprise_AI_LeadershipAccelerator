import { Router, type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import { sendValidated } from '../campusRoutes';
import { fail, govDeciders } from './boardRouteKit';
import { BRIEF_KINDS, type BriefKind } from '../../services/board/govBriefs';

/**
 * The Brief buttons (GV3.1, Gov Contracts process Release 3; design "The Brief button"). Session CC-20261205-sch1.
 * Behind the board sign-in (boardRoutes mounts requireBoard on /api/board), then requireBriefAccess:
 *
 *   GET /api/board/gov/brief?kind=intern               an active gov member: the CALLER'S OWN assigned contracts only
 *   GET /api/board/gov/brief?kind=sharath              a gov_proposals holder (the gov_contracts section) or Ali
 *   GET /api/board/gov/brief?kind=ali                  Ali only (GOV_DECIDERS, default ali@colaberry.com; Kes left out)
 *   GET /api/board/gov/brief?kind=contract&projectId=  the intern assigned to it (a working role), Sharath, Ali
 *
 *   200 the brief model (govBriefs.ts)   400 bad kind / projectId (projectId only, and always, with kind=contract)
 *   403 not allowed, before anything is read   404 no such live contract   503 no gov workspace   500 logged with its error class
 *
 * Read only. The page itself is drawn by SYNAPSE (extension/govbriefpage.js) and server-side by govBriefHtml.renderGovBriefHtml.
 */
const router = Router();

const Query = z.object({ kind: z.enum(BRIEF_KINDS), projectId: z.string().uuid().optional() }).strict()
  .refine((q) => (q.kind === 'contract') === (q.projectId !== undefined), { message: 'projectId goes with kind=contract, and only with it' });

const isDecider = (email: string) => govDeciders().includes(email.trim().toLowerCase());
const holdsGovSection = (sections: readonly string[] | undefined) => !!sections?.includes('gov_contracts');

function deny(res: Response, error: string, errorClass: string): void {
  res.status(403).json({ error, error_class: errorClass });
}

/** Who may press which Brief. Every refusal is a 403 before any data is read. */
export async function requireBriefAccess(req: Request, res: Response, next: NextFunction): Promise<void> {
  const q = Query.safeParse(req.query);
  if (!q.success) { res.status(400).json({ error: 'Which Brief? kind is intern, sharath, ali or contract (with its projectId).', error_class: 'ValidationError' }); return; }
  const who = req.board!;
  const { kind, projectId } = q.data;
  res.locals.brief = { kind, projectId: projectId ?? null };
  if (kind === 'ali') { if (isDecider(who.email)) { next(); return; } deny(res, "Ali's Brief is Ali's only.", 'NotAGovDecider'); return; }
  if (kind === 'sharath') {
    if (holdsGovSection(who.sections) || isDecider(who.email)) { next(); return; }
    deny(res, "Sharath's Brief is for the gov proposals lead and Ali.", 'NotGovProposals'); return;
  }
  if (kind === 'intern') { if (who.govMember) { next(); return; } deny(res, 'You are not on a gov contract.', 'NotAGovMember'); return; }
  if (isDecider(who.email) || holdsGovSection(who.sections)) { next(); return; }
  try {
    if (who.govProjects.includes(projectId!)) {
      const { assignedGovProjects } = await import('../../services/board/govAssigned');
      if ((await assignedGovProjects(who.email, [projectId!])).includes(projectId!)) { next(); return; }
    }
    deny(res, 'Only the intern assigned to this contract, Sharath or Ali opens its Brief.', 'NotYourContract');
  } catch (err) { fail(res, err, 'board_gov_brief_access_failed'); }
}

const Turn = z.object({ who: z.enum(['intern', 'sharath', 'ali', 'nobody', 'unknown']), label: z.string(), source: z.enum(['approvals', 'stage', 'needs', 'work_tabs', 'none']) }).strict();
const Head = { generatedAt: z.string(), generatedAtCt: z.string(), nextThing: z.string().nullable() };
const n = z.number(), nn = z.number().nullable(), s = z.string(), sn = z.string().nullable();

const InternOut = z.object({ kind: z.literal('intern'), ...Head, person: s, counts: z.object({ contracts: n, yourTurn: n, priority: n }).strict(),
  contracts: z.array(z.object({ projectId: s, title: s, agency: sn, stage: s, stageLabel: s, daysLeft: nn, timeLeft: s, priority: z.boolean(),
    openNeeds: nn, whoseTurn: Turn, next: s }).strict()) }).strict();
const SharathOut = z.object({ kind: z.literal('sharath'), ...Head, counts: z.object({ needs: n, packages: n, filings: n, results: n }).strict(),
  needs: z.array(z.object({ projectId: s, contract: s, ask: s, waitingSinceCt: sn, daysWaiting: nn, fatal: z.boolean() }).strict()),
  packages: z.array(z.object({ projectId: s, contract: s, documents: n, readySinceCt: sn, closeDateCt: sn, daysLeft: nn }).strict()),
  filings: z.array(z.object({ projectId: s, contract: s, closeDateCt: s, daysLeft: n, status: s }).strict()),
  results: z.array(z.object({ projectId: s, contract: s, submittedAtCt: sn, externalRef: sn }).strict()), problems: z.array(s) }).strict();
const AliOut = z.object({ kind: z.literal('ali'), ...Head, counts: z.object({ decisions: n, bids: n, contracts: n, stuck: n }).strict(),
  decisions: z.array(z.object({ kind: z.enum(['bid_or_not', 'gold_gate', 'approval']), projectId: s, contract: s, detail: s, daysLeft: nn }).strict()),
  bids: z.array(z.object({ id: s, title: s, agency: sn, daysLeft: nn, timeLeft: s, band: s, label: s, reasons: z.array(s) }).strict()),
  pipeline: z.array(z.object({ stage: s, label: s, count: n }).strict()),
  stuck: z.array(z.object({ projectId: s, contract: s, stageLabel: s, daysStuck: n, lastMoveCt: s }).strict()) }).strict();
const Readiness = z.object({ pct: n, passing: n, total: n }).strict().nullable();
const ContractCore = z.object({ projectId: s, title: s, agency: sn, stage: s, stageLabel: s, closeDate: sn, daysLeft: nn, priority: z.boolean(),
  interns: z.array(s), waitingOn: s, nextSteps: z.array(s), needs: z.array(z.object({ key: s, ask: s, kind: s, blocking: s }).strict()).nullable(),
  readiness: Readiness, stories: z.object({ total: n, verified: n, turn: sn }).strict().nullable(), ticketUrl: sn }).strict();
const ContractOut = z.object({ kind: z.literal('contract'), generatedAt: s, generatedAtCt: s, projectId: s, title: s, agency: sn, where: s, stage: s,
  waitsOn: Turn, nextStep: s, daysLeft: nn, timeLeft: s, priority: z.boolean(), openNeeds: nn, readiness: Readiness,
  tabs: z.array(z.object({ label: s, state: s }).strict()), brief: ContractCore }).strict();
export const GovBriefOut = z.discriminatedUnion('kind', [InternOut, SharathOut, AliOut, ContractOut]);

router.get('/api/board/gov/brief', requireBriefAccess, async (req, res) => {
  const { kind, projectId } = res.locals.brief as { kind: BriefKind; projectId: string | null };
  try {
    const { loadGovBriefModel } = await import('../../services/board/govBriefsLoad');
    const out = await loadGovBriefModel(kind, req.board!, projectId);
    if (out.status === 'not_found') { res.status(404).json({ error: 'That contract is not on your board.', error_class: 'NotFound' }); return; }
    if (out.status === 'unavailable') { res.status(503).json({ error: 'The government contracts workspace is not configured.', error_class: 'UpstreamUnavailable' }); return; }
    sendValidated(res, GovBriefOut as unknown as z.ZodType<typeof out.model>, out.model, 'board_gov_brief_kind');
  } catch (err) { fail(res, err, 'board_gov_brief_kind_failed'); }
});

export default router;
