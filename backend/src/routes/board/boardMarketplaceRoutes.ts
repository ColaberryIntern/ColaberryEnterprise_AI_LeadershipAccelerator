import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { sendValidated } from '../campusRoutes';
import { fail, requireApprover } from './boardRouteKit';
import {
  briefView, listQueries, pasteAndScore, PERSON_STATUSES, PULL_DISABLED, queryExists, setStatus, workList,
} from '../../services/marketplace/marketplaceBoard';
import { PasteParseError } from '../../services/marketplace/pasteParser';
import { OpportunityNotFoundError, OpportunityValidationError } from '../../services/marketplace/opportunityRepo';
import { IllegalTransitionError } from '../../services/marketplace/opportunityStatus';

/**
 * Marketplace on the Tab Board (Marketplace Intake MK2.1, CC-20261206-ab28). Behind the board sign-in (requireBoard at
 * the /api/board mount) and, on every route here, requireApprover: only Ali and Kes see marketplace work (Ali, M0 Q2 A).
 *
 *   GET  /api/board/marketplace/work            go + look opportunities, sorted band, score, newest; ?all=1 adds the rest
 *   GET  /api/board/marketplace/queries         the active saved searches
 *   POST /api/board/marketplace/pull            { queryId } -> 200 { disabled: true, message } (no Upwork reads until M1)
 *   POST /api/board/marketplace/paste           { url?, text?, platform? } -> stored once, then scored
 *   GET  /api/board/marketplace/:id/brief       the opportunity and its one-page Brief (MK2.2: same HTML Basecamp gets)
 *   POST /api/board/marketplace/:id/status      { to, note? } a person's move: submitted, interview, won, lost, expired, delivered
 *   POST /api/board/marketplace/:id/ticket      Open (MK2.3): its own Basecamp list + 4 to-dos + Brief; 201 first, 200 after
 *   POST /api/board/marketplace/:id/brief-post  Post Brief (MK2.3): a fresh Basecamp copy; one-minute double-click guard
 *   GET  /api/board/marketplace/metrics         MK3.3: measured SYNAPSE efficiency (medians, counts, win rate, builds)
 *   POST /api/board/marketplace/:id/ladder      Won (MK3.2): write the Claude Code build ladder into its list, then
 *                                               building; also Retry ladder. Built from the person's Won scope note.
 *   POST /api/board/marketplace/:id/sync        Retry sync (MK3.1): apply any pending Basecamp effects of its status changes
 *   POST /api/board/marketplace/:id/draft       Draft (MK2.4): { overrideAiRestriction? } -> the checked draft, posted on
 *                                               the "Draft proposal" to-do. Drafts only; nothing is ever submitted.
 *
 * The system never submits a proposal: "submitted" here RECORDS that Ali submitted it himself, as the signed-in person.
 * 400 malformed input, 404 unknown id, 409 illegal transition, 500 logged (board copy, no internals).
 */
const router = Router();
router.use('/api/board/marketplace', requireApprover);

const Id = z.string().uuid();
const WorkQuery = z.object({ all: z.enum(['0', '1']).optional() }).strict();
const PullBody = z.object({ queryId: Id }).strict();
const PasteBody = z.object({
  url: z.string().trim().max(2000).optional().nullable(),
  text: z.string().max(100_000).optional().nullable(),
  platform: z.enum(['upwork', 'freelancer', 'linkedin', 'manual']).optional().nullable(),
}).strict().refine((b) => Boolean(b.url?.trim() || b.text?.trim()), { message: 'Paste the job text or its link.' });
const StatusBody = z.object({ to: z.enum(PERSON_STATUSES), note: z.string().trim().max(2000).optional().nullable() }).strict();

const Card = z.object({
  id: z.string(), source: z.string(), sourceJobId: z.string(), url: z.string().nullable(), title: z.string(),
  budgetType: z.string(), budgetMin: z.number().nullable(), budgetMax: z.number().nullable(), proposalsCount: z.number().nullable(),
  status: z.string(), score: z.number().nullable(), band: z.string().nullable(), bcListUrl: z.string().nullable(),
  pulledBy: z.string().nullable(), postedAt: z.string().nullable(), createdAt: z.string(), contentExpired: z.boolean(),
  bcSync: z.object({ pending: z.number(), failures: z.number(), outOfSync: z.boolean() }).strict().optional(),
}).strict();
const Detail = Card.extend({
  description: z.string().nullable(), skills: z.array(z.string()), client: z.record(z.string(), z.unknown()).nullable(),
  scoreBreakdown: z.unknown(), matchedServiceIds: z.array(z.string()), matchedCaseStudyIds: z.array(z.string()), updatedAt: z.string(),
}).strict();
const WorkOut = z.object({ opportunities: z.array(Card) }).strict();
const QueriesOut = z.object({ queries: z.array(z.object({ id: z.string(), name: z.string(), keywords: z.array(z.string()),
  category: z.string().nullable(), minBudget: z.number().nullable() }).strict()) }).strict();
const PasteOut = z.object({ opportunity: Detail, inserted: z.boolean(), scored: z.boolean(), scoreNote: z.string().nullable() }).strict();
const BriefOut = z.object({ opportunity: Detail, brief: z.object({ title: z.string(), headline: z.string(), html: z.string() }).strict() }).strict();
const SyncBody = z.object({}).strict();
const SyncOut = z.object({ pending: z.number(), failures: z.number(), outOfSync: z.boolean(), written: z.number() }).strict();
// sync: null when it has no Basecamp list yet, or when the sync itself could not run (logged; the status still changed).
const StatusOut = z.object({ from: z.string(), to: z.string(), same: z.boolean(), sync: SyncOut.nullable() }).strict();

const bad = (res: Response, error: string) => res.status(400).json({ error, error_class: 'ValidationError' });
const firstIssue = (e: z.ZodError) => e.issues[0]?.message ?? 'Invalid request.';

router.get('/api/board/marketplace/work', async (req, res) => {
  const q = WorkQuery.safeParse(req.query);
  if (!q.success) { bad(res, firstIssue(q.error)); return; }
  try {
    sendValidated(res, WorkOut, { opportunities: await workList(q.data.all === '1') }, 'board_marketplace_work');
  } catch (err) { fail(res, err, 'board_marketplace_work_failed'); }
});

router.get('/api/board/marketplace/queries', async (_req, res) => {
  try {
    sendValidated(res, QueriesOut, { queries: await listQueries() }, 'board_marketplace_queries');
  } catch (err) { fail(res, err, 'board_marketplace_queries_failed'); }
});

const Num = z.number().nullable();
const MetricsOut = z.object({
  stages: z.array(z.object({ key: z.string(), label: z.string(), medianMinutes: Num, n: z.number() }).strict()),
  counts: z.record(z.string(), z.number()), submitted: z.number(),
  winRate: z.object({ value: Num, won: z.number(), lost: z.number() }).strict(), avgWonValue: Num,
  builds: z.object({ medianHours: Num, n: z.number(), items: z.array(z.object({ id: z.string(), hours: z.number() }).strict()) }).strict(),
}).strict();
const MetricsQuery = z.object({}).strict();

// MK3.3: read-only; approvers only (the average won value is internal).
router.get('/api/board/marketplace/metrics', async (req, res) => {
  if (!MetricsQuery.safeParse(req.query ?? {}).success) { bad(res, 'Metrics take no query.'); return; }
  try {
    const { loadMetrics } = await import('../../services/marketplace/marketplaceMetricsIo');
    sendValidated(res, MetricsOut, await loadMetrics(), 'board_marketplace_metrics');
  } catch (err) { fail(res, err, 'board_marketplace_metrics_failed'); }
});

router.post('/api/board/marketplace/pull', async (req, res) => {
  const b = PullBody.safeParse(req.body ?? {});
  if (!b.success) { bad(res, firstIssue(b.error)); return; }
  try {
    if (!(await queryExists(b.data.queryId))) { res.status(404).json({ error: 'That saved search does not exist.' }); return; }
    res.json(PULL_DISABLED);
  } catch (err) { fail(res, err, 'board_marketplace_pull_failed'); }
});

router.post('/api/board/marketplace/paste', async (req, res) => {
  const b = PasteBody.safeParse(req.body ?? {});
  if (!b.success) { bad(res, firstIssue(b.error)); return; }
  try {
    const out = await pasteAndScore(b.data, req.board!.email);
    res.status(out.inserted ? 201 : 200);
    sendValidated(res, PasteOut, out, 'board_marketplace_paste');
  } catch (err) {
    if (err instanceof PasteParseError || err instanceof OpportunityValidationError) { bad(res, err.message); return; }
    fail(res, err, 'board_marketplace_paste_failed');
  }
});

/** Every :id route: a malformed id is a 404 before anything is read (no hint whether ids exist). */
function opportunityId(req: Request, res: Response): string | null {
  const id = Id.safeParse(req.params.id);
  if (!id.success) { res.status(404).json({ error: 'Not found' }); return null; }
  return id.data;
}

router.get('/api/board/marketplace/:id/brief', async (req, res) => {
  const id = opportunityId(req, res); if (!id) return;
  try {
    const v = await briefView(id);
    if (!v) { res.status(404).json({ error: 'Not found' }); return; }
    sendValidated(res, BriefOut, v, 'board_marketplace_brief');
  } catch (err) { fail(res, err, 'board_marketplace_brief_failed'); }
});

router.post('/api/board/marketplace/:id/status', async (req, res) => {
  const id = opportunityId(req, res); if (!id) return;
  const b = StatusBody.safeParse(req.body ?? {});
  if (!b.success) { bad(res, firstIssue(b.error)); return; }
  try {
    const moved = await setStatus(id, b.data.to, req.board!.email, b.data.note);
    sendValidated(res, StatusOut, { ...moved, sync: await syncQuietly(id) }, 'board_marketplace_status');
  } catch (err) {
    if (err instanceof OpportunityNotFoundError) { res.status(404).json({ error: 'Not found' }); return; }
    if (err instanceof IllegalTransitionError) { res.status(409).json({ error: err.message, error_class: 'IllegalTransition' }); return; }
    fail(res, err, 'board_marketplace_status_failed');
  }
});

/** MK3.1: the status is already committed; a sync problem is logged and shown, never a failed status change. */
async function syncQuietly(id: string): Promise<z.infer<typeof SyncOut> | null> {
  try {
    const { syncOpportunity } = await import('../../services/marketplace/marketplaceSyncIo');
    return await syncOpportunity(id);
  } catch (err) {
    console.warn(JSON.stringify({ level: 'warn', service: 'backend', event: 'marketplace_sync_run_failed', outcome: 'failure',
      error_class: (err as Error)?.name ?? 'UnknownError', context: { opportunity: id } }));
    return null;
  }
}

// Retry sync: no body. 200 { sync } (sync null = no Basecamp list yet), 404 unknown id.
router.post('/api/board/marketplace/:id/sync', async (req, res) => {
  const id = opportunityId(req, res); if (!id) return;
  if (!SyncBody.safeParse(req.body ?? {}).success) { bad(res, 'Retry sync takes no body.'); return; }
  try {
    const { getOpportunity } = await import('../../services/marketplace/opportunityRepo');
    if (!(await getOpportunity(id))) { res.status(404).json({ error: 'Not found' }); return; }
    const { syncOpportunity } = await import('../../services/marketplace/marketplaceSyncIo');
    sendValidated(res, z.object({ sync: SyncOut.nullable() }).strict(), { sync: await syncOpportunity(id) }, 'board_marketplace_sync');
  } catch (err) { fail(res, err, 'board_marketplace_sync_failed'); }
});

const LadderOut = z.object({ kind: z.enum(['written', 'exists', 'partial']), groups: z.number().optional(), todos: z.number().optional(),
  pending: z.array(z.string()).optional(), url: z.string().nullable() }).strict();
const LADDER_REFUSAL: Record<string, [number, string]> = {
  not_found: [404, 'NotFound'], not_won: [409, 'NotWon'], no_list: [409, 'NoTicket'], no_scope: [409, 'NoScope'], model_failed: [502, 'UpstreamUnavailable'],
};

// Won (MK3.2) and Retry ladder: no body. 200 written/exists/partial; 409 not won, no list, no scope; 502 model failed.
router.post('/api/board/marketplace/:id/ladder', async (req, res) => {
  const id = opportunityId(req, res); if (!id) return;
  if (!SyncBody.safeParse(req.body ?? {}).success) { bad(res, 'The ladder takes no body.'); return; }
  try {
    const { writeLadder } = await import('../../services/marketplace/buildLadderIo');
    const out = await writeLadder(id, req.board!.email);
    if (!('message' in out)) { sendValidated(res, LadderOut, out, 'board_marketplace_ladder'); return; } // written, exists or partial
    const [code, cls] = LADDER_REFUSAL[out.kind];
    res.status(code).json({ error: out.message, error_class: cls });
  } catch (err) { fail(res, err, 'board_marketplace_ladder_failed'); }
});

const TicketOut = z.object({ url: z.string(), opened: z.boolean(), pending: z.array(z.string()) }).strict();

router.post('/api/board/marketplace/:id/ticket', async (req, res) => {
  const id = opportunityId(req, res); if (!id) return;
  try {
    const { ensureMarketplaceTicket } = await import('../../services/marketplace/marketplaceTicketIo');
    const out = await ensureMarketplaceTicket(id, req.board!.email);
    if (out.kind === 'not_found') { res.status(404).json({ error: 'Not found' }); return; }
    if (out.kind === 'not_scored') { res.status(409).json({ error: out.message, error_class: 'IllegalTransition' }); return; }
    if (out.kind === 'failed') { res.status(502).json({ error: out.message, error_class: 'UpstreamUnavailable' }); return; }
    res.status(out.kind === 'opened' ? 201 : 200);
    sendValidated(res, TicketOut, { url: out.url, opened: out.kind === 'opened', pending: out.pending }, 'board_marketplace_ticket');
  } catch (err) { fail(res, err, 'board_marketplace_ticket_failed'); }
});

const BriefPostBody = z.object({}).strict();

router.post('/api/board/marketplace/:id/brief-post', async (req, res) => {
  const id = opportunityId(req, res); if (!id) return;
  if (!BriefPostBody.safeParse(req.body ?? {}).success) { bad(res, 'Post Brief takes no body: the server renders the Basecamp copy.'); return; }
  try {
    const { postMarketplaceBrief } = await import('../../services/marketplace/marketplaceTicketIo');
    const outcome = await postMarketplaceBrief(id, 'manual', req.board!.email);
    if (outcome === 'no_ticket') { res.status(409).json({ error: 'Open it first: it has no Basecamp list yet.', error_class: 'NoTicket' }); return; }
    if (outcome === 'not_found') { res.status(404).json({ error: 'Not found' }); return; }
    res.json({ outcome });
  } catch (err) { fail(res, err, 'board_marketplace_brief_post_failed'); }
});

const DraftBody = z.object({ overrideAiRestriction: z.boolean().optional() }).strict();
const DraftOut = z.object({
  version: z.number().int(), resumed: z.boolean(), pending: z.array(z.string()), flags: z.array(z.string()), text: z.string(),
  draft: z.object({
    coverLetter: z.string(), deliveredBy: z.string(),
    milestones: z.array(z.object({ name: z.string(), weeks: z.number().nullable(), price: z.string() }).strict()),
    screeningAnswers: z.array(z.object({ question: z.number(), answer: z.string() }).strict()),
    citations: z.array(z.object({ claim: z.string(), quote: z.string(), source: z.string() }).strict()),
  }).strict(),
}).strict();
const DRAFT_REFUSAL = { not_open: 'NotOpen', content_purged: 'ContentPurged', ai_restricted: 'AiRestricted' } as const;

router.post('/api/board/marketplace/:id/draft', async (req, res) => {
  const id = opportunityId(req, res); if (!id) return;
  const b = DraftBody.safeParse(req.body ?? {});
  if (!b.success) { bad(res, firstIssue(b.error)); return; }
  try {
    const { draftProposal } = await import('../../services/marketplace/draftProposalIo');
    const { draftText, flagsOf } = await import('../../services/marketplace/draftProposalRender');
    const out = await draftProposal(id, req.board!.email, b.data);
    if (out.kind === 'not_found') { res.status(404).json({ error: 'Not found' }); return; }
    if (out.kind === 'model_failed') { res.status(502).json({ error: out.message, error_class: 'UpstreamUnavailable' }); return; }
    if (out.kind !== 'drafted') { res.status(409).json({ error: out.message, error_class: DRAFT_REFUSAL[out.kind] }); return; }
    sendValidated(res, DraftOut, {
      version: out.version, resumed: out.resumed, pending: out.pending, flags: flagsOf(out.checks), text: draftText(out.draft), draft: out.draft,
    }, 'board_marketplace_draft');
  } catch (err) { fail(res, err, 'board_marketplace_draft_failed'); }
});

export default router;
