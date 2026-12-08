import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { fail, govDeciders, requireGovDecider } from './boardRouteKit';
import { sendValidated } from '../campusRoutes';
import { GOV_RESULTS, RecordResultBody, canApproveAward, canRecordResult } from '../../services/factory/govAward';
import type { AwardDeps } from '../../services/factory/govAwardService';

/**
 * GV3.4 "Won: Ali approves the contract, the project becomes a delivery build". Behind the board sign-in (boardRoutes mounts
 * requireBoard on /api/board). Mounted BEFORE boardGovRoutes, so no /api/board/gov/:projectId route ever reads these paths.
 *
 *   GET  /api/board/gov/contracts/:projectId/award           200 status + canRecord/canApprove   403 not on the contract   404
 *   GET  /api/board/gov/awards?ids=<id,id,...>               200 { awards[] } for the board's cards (at most 50; others skipped)
 *   POST /api/board/gov/contracts/:projectId/award/result    {result: won|lost|pass, reason} (reason required for lost/pass)
 *        201 first record   200 the same result again (the same record)   409 a different result is already recorded
 *        403 not the assigned intern, the gov lead (Sharath) or the gov decider (Ali)   400 bad body
 *   POST /api/board/gov/contracts/:projectId/award/approve   Ali only (GOV_DECIDERS; 403 for anyone else, Kes included)
 *        201 approved now (project -> building, delivery list opened)   200 already approved (the same approval; a failed
 *        list or comment is retried)   409 NotWon | StatusNotMovable   deliveryList.state says whether Basecamp landed
 *   500 logged with its error class.
 */
const router = Router();
const ProjectId = z.string().uuid();
const MAX_IDS = 50;

type Who = NonNullable<Request['board']>;
const norm = (e: string): string => String(e ?? '').trim().toLowerCase();

let depsFactory: () => Promise<AwardDeps> = async () => {
  const { sqlGovAwardStore } = await import('../../services/factory/govAwardStore');
  const { ensureDeliveryList, defaultDeliveryListDeps } = await import('../../services/factory/govAwardDeliveryList');
  const listDeps = await defaultDeliveryListDeps();
  const { emitGovEvent } = await import('../../services/factory/govBasecampRunner');
  return { store: sqlGovAwardStore(), deliveryList: (i) => ensureDeliveryList(i, listDeps),
    closeTicket: (i) => emitGovEvent({ type: 'result_recorded', projectId: i.projectId, contractTitle: i.title, result: i.result, reason: i.reason, at: i.at }) };
};
/** Tests: replace the store and Basecamp with fakes. */
export function setGovAwardDeps(f: () => Promise<AwardDeps>): void { depsFactory = f; }

async function leadEmail(): Promise<string> { return (await import('../../services/board/govTeam')).govLeadEmail(); }

/** The subset of ids this person is assigned to work on (a working role; govAssigned.ts). */
async function assignedOf(who: Who, ids: string[]): Promise<Set<string>> {
  const mine = ids.filter((id) => who.govProjects.includes(id));
  if (!mine.length) return new Set();
  const { assignedGovProjects } = await import('../../services/board/govAssigned');
  return new Set(await assignedGovProjects(who.email, mine));
}

interface Access { view: boolean; record: boolean; approve: boolean }
async function accessFor(who: Who, ids: string[]): Promise<Map<string, Access>> {
  const deciders = govDeciders(), lead = await leadEmail();
  const team = who.isApprover || Boolean(who.govTeam) || canApproveAward(who.email, deciders) || norm(who.email) === lead;
  const assigned = await assignedOf(who, ids);
  return new Map(ids.map((id) => {
    const record = canRecordResult({ email: who.email, assigned: assigned.has(id) }, deciders, lead);
    return [id, { view: team || record, record, approve: canApproveAward(who.email, deciders) }];
  }));
}

const ResultOut = z.object({ result: z.enum(GOV_RESULTS), reason: z.string().nullable(), recordedBy: z.string(), recordedAt: z.string(), recordedAtCt: z.string() }).strict();
const ApprovalOut = z.object({ approvedBy: z.string(), approvedAt: z.string(), approvedAtCt: z.string(), listUrl: z.string().nullable() }).strict();
const Next = z.enum(['record_result', 'ali_approves', 'create_delivery_list', 'delivery_build', 'closed']);
const StatusOut = z.object({ projectId: z.string(), title: z.string(), projectStatus: z.string(), result: ResultOut.nullable(),
  approval: ApprovalOut.nullable(), next: Next, canRecord: z.boolean(), canApprove: z.boolean() }).strict();
const RecordOut = z.object({ created: z.boolean(), result: ResultOut, next: Next, ticket: z.enum(['open', 'closed', 'close_failed']), note: z.string().nullable() }).strict();
const ListOut = z.union([
  z.object({ state: z.enum(['created', 'already']), listId: z.string(), listUrl: z.string(), comment: z.string(), commentError: z.string().optional() }).strict(),
  z.object({ state: z.enum(['failed', 'in_flight', 'no_ticket']), errorClass: z.string(), message: z.string() }).strict(),
]);
const ApproveOut = z.object({ created: z.boolean(), approval: ApprovalOut, projectStatus: z.string(), next: Next, deliveryList: ListOut }).strict();

function badId(res: Response): void { res.status(400).json({ error: 'Which contract?', error_class: 'ValidationError' }); }

router.get('/api/board/gov/awards', async (req, res) => {
  const raw = String(req.query.ids ?? '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
  const ids = [...new Set(raw)].filter((id) => ProjectId.safeParse(id).success).slice(0, MAX_IDS);
  try {
    const access = await accessFor(req.board!, ids);
    const { awardStatus } = await import('../../services/factory/govAwardService');
    const deps = await depsFactory();
    const awards = [];
    for (const id of ids) {
      const a = access.get(id)!;
      if (!a.view) continue;
      const s = await awardStatus(id, deps);
      if (s) awards.push({ ...s, canRecord: a.record, canApprove: a.approve });
    }
    sendValidated(res, z.object({ awards: z.array(StatusOut) }).strict(), { awards }, 'board_gov_awards');
  } catch (err) { fail(res, err, 'board_gov_awards_failed'); }
});

router.get('/api/board/gov/contracts/:projectId/award', async (req, res) => {
  const id = ProjectId.safeParse(req.params.projectId);
  if (!id.success) { badId(res); return; }
  try {
    const a = (await accessFor(req.board!, [id.data])).get(id.data)!;
    if (!a.view) { res.status(403).json({ error: 'Only the gov team or the intern on this contract sees its result.', error_class: 'NotYourContract' }); return; }
    const { awardStatus } = await import('../../services/factory/govAwardService');
    const s = await awardStatus(id.data, await depsFactory());
    if (!s) { res.status(404).json({ error: 'That gov contract is not on file.', error_class: 'NotFound' }); return; }
    sendValidated(res, StatusOut, { ...s, canRecord: a.record, canApprove: a.approve }, 'board_gov_award');
  } catch (err) { fail(res, err, 'board_gov_award_failed'); }
});

router.post('/api/board/gov/contracts/:projectId/award/result', async (req, res) => {
  const id = ProjectId.safeParse(req.params.projectId);
  if (!id.success) { badId(res); return; }
  try {
    const a = (await accessFor(req.board!, [id.data])).get(id.data)!;
    if (!a.record) { res.status(403).json({ error: 'Only the intern assigned to this contract, Sharath or Ali records its result.', error_class: 'NotAResultRecorder' }); return; }
    const body = RecordResultBody.safeParse(req.body ?? {});
    if (!body.success) {
      res.status(400).json({ error: body.error.issues.map((i) => i.message).join(' '), error_class: 'ValidationError' }); return;
    }
    const { recordResult } = await import('../../services/factory/govAwardService');
    const out = await recordResult(id.data, body.data, req.board!.email, await depsFactory());
    res.status(out.status);
    if (out.status >= 400) { res.json(out.body); return; }
    sendValidated(res, RecordOut, out.body as z.infer<typeof RecordOut>, 'board_gov_award_result');
  } catch (err) { fail(res, err, 'board_gov_award_result_failed'); }
});

router.post('/api/board/gov/contracts/:projectId/award/approve', requireGovDecider, async (req, res) => {
  const id = ProjectId.safeParse(req.params.projectId);
  if (!id.success) { badId(res); return; }
  try {
    const { approveAward } = await import('../../services/factory/govAwardService');
    const out = await approveAward(id.data, { email: req.board!.email, name: req.board!.name }, await depsFactory());
    res.status(out.status);
    if (out.status >= 400) { res.json(out.body); return; }
    sendValidated(res, ApproveOut, out.body as z.infer<typeof ApproveOut>, 'board_gov_award_approve');
  } catch (err) { fail(res, err, 'board_gov_award_approve_failed'); }
});

export default router;
