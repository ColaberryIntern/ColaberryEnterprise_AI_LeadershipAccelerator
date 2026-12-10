import { Router, type Request } from 'express';
import { z } from 'zod';
import { sendValidated } from '../campusRoutes';
import { fail, requireGovTeam } from './boardRouteKit';

/**
 * GP2 (CC-20261205-sch1): one gov contract's full proposal record, for the Enterprise tab's Active projects card.
 *
 *   GET /api/board/gov/:projectId/project
 *     401 no board sign-in (requireBoard, mounted on /api/board)   403 not the gov team or an approver (requireGovTeam)
 *     400 the id is not a uuid   404 no gov qualification names this project   500 logged
 *     200 GovProjectRecord (services/board/govProjectRecord.ts), validated here. A non-approver never gets pricing.
 * ?as=<role> (View as): pricing follows the viewed role (viewedAs below).
 * The "From Basecamp" part never fails the request: it is the cached copy, a stale copy, or { unavailable: true }.
 */
const router = Router();
const ProjectId = z.string().uuid();

const Iso = z.string().nullable();
const Gap = z.object({ question: z.string(), section: z.string(), docKey: z.string(), answer: z.string().nullable(), resolvedAt: Iso }).strict();
const FeedItem = z.object({ kind: z.enum(['comment', 'completed']), id: z.string(), at: z.string(), who: z.string(), text: z.string() }).strict();
export const RecordOut = z.object({
  projectId: z.string().uuid(),
  title: z.string(),
  decision: z.string().nullable(),
  dueOn: z.string().nullable(),
  includesPricing: z.boolean(),
  requirements: z.unknown(),
  bundle: z.object({ files: z.array(z.object({ name: z.string(), size: z.number(), kind: z.string() }).strict()) }).strict(),
  extraction: z.object({ data: z.unknown(), truncated: z.boolean(), bytes: z.number() }).strict(),
  documents: z.array(z.object({ key: z.string(), title: z.string(), status: z.string(),
    latestVersion: z.object({ version: z.number(), createdAt: Iso, passes: z.boolean(), pageCount: z.number().nullable() }).strict().nullable(),
    gate: z.object({ name: z.string().nullable(), verdict: z.string(), at: Iso }).strict().nullable() }).strict()),
  gaps: z.object({ open: z.array(Gap), answered: z.array(Gap) }).strict(),
  interns: z.array(z.object({ name: z.string(), email: z.string(), role: z.string() }).strict()),
  submission: z.object({ status: z.string(), exportedAt: Iso, submittedAt: Iso, acknowledgedAt: Iso }).strict().nullable(),
  outcome: z.object({ result: z.string(), note: z.string().nullable(), recordedAt: Iso }).strict().nullable(),
  basecamp: z.object({ items: z.array(FeedItem), stale: z.literal(true).optional(), staleSince: z.string().optional(),
    unavailable: z.literal(true).optional(), noTicket: z.literal(true).optional() }).strict(),
  progress: z.object({ noUpdateSince: z.string().nullable(), updatesPaused: z.boolean() }).strict().optional(), // GP4
}).strict();

/**
 * GP2b: under View as (?as=<role>, AB1.1), pricing follows the VIEWED role, never the real login: an approver previewing
 * anyone else sees what that person would see, so a non-owner role never gets pricing. Only ?as=owner (Ali viewing his own
 * tab) keeps it. The gate in front (requireGovTeam) is still the real login's; View as only ever narrows.
 */
export function viewedAs(req: Request): { isApprover: boolean } {
  const as = req.query.as; // anything present that is not exactly 'owner' (an array, a blank, any role) narrows
  return { isApprover: !!req.board!.isApprover && (as === undefined || as === 'owner') };
}

router.get('/api/board/gov/:projectId/project', requireGovTeam, async (req, res) => {
  const id = ProjectId.safeParse(req.params.projectId);
  if (!id.success) { res.status(400).json({ error: 'That is not a contract id.', error_class: 'ValidationError' }); return; }
  try {
    const [{ loadGovProjectRecord }, { sqlRecordSource }, { govBcFeed }] = await Promise.all([
      import('../../services/board/govProjectRecord'), import('../../services/board/govProjectRecordSql'), import('../../services/board/govBcFeed')]);
    const feed = govBcFeed();
    const record = await loadGovProjectRecord(id.data, viewedAs(req), sqlRecordSource(), (p) => feed.feed(p));
    if (!record) { res.status(404).json({ error: 'That is not a gov contract.', error_class: 'NotFound' }); return; }
    sendValidated(res, RecordOut, record, 'board_gov_project');
  } catch (err) { fail(res, err, 'board_gov_project_failed'); }
});

export default router;
