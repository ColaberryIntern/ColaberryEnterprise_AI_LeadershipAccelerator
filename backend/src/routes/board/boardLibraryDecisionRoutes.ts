import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { librarySettings } from '../../services/library/libraryAccessService';
import { decideShare, DECISIONS, NOTE_MAX } from '../../services/library/libraryDecide';
import { pullVersion } from '../../services/library/libraryPull';
import { PullBody, PullOut } from './boardLibrarySchemas';
import { trackShare } from '../../services/library/libraryQueue';
import { AUDIENCES, LibraryInvalid, LIBRARY_TYPES, VERSION_STATUSES } from '../../services/library/libraryTypes';
import { sendValidated } from '../campusRoutes';
import { handle, libraryContext, libraryLog } from './boardLibraryRoutes';

/**
 * Deciding Library shares on the board (LB2.5, CC-20261201-hn2n). Mounted in boardRoutes.ts after requireBoard and BEFORE
 * boardLibraryRoutes (whose last handler is the Library 404). Each route applies libraryContext itself: a correlation id,
 * then 503 LibraryUnavailable when a Library table, index, rule or trigger is missing.
 *
 *   POST /api/board/library/shares/:id/decide    approve (with the audience the approver confirmed), send back (a note) or
 *                                                 reject (a reason); with the sha256 read and the expected live version (C4)
 *   POST /api/board/library/versions/:id/pull    LB4.4: pull an approved version, with a reason and the sha256 read; the
 *                                                 newest earlier approved version goes live when C16 and D2 allow it
 *   GET  /api/board/track/library/:versionId     the request panel for one share (registered by boardTrackRoutes.ts):
 *                                                 every field and file, the check result, and the live version for an update
 *
 * No requireApprover here: it answers 403, which signs the board out (C10). Who may decide is libraryDecide's check (Q3 = B:
 * the Library approver only), answered as 409 NotAllowed; the tracker answers everyone else with the Library's ordinary
 * 404, the same as a missing id (C18). After sign-in nothing here is 401 or 403. Logs: ids, counts and classes only.
 */
const router = Router();

const Id = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);

export const DecideBody = z.object({
  decision: z.enum(DECISIONS),
  decisionKey: z.string().regex(/^[A-Za-z0-9._:-]{8,64}$/),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  expectedLiveVersionId: Id.nullable(),
  audience: z.enum(AUDIENCES).optional(),
  note: z.string().max(NOTE_MAX).optional(),
}).strict();

export const DecideOut = z.object({
  versionId: z.string(), itemId: z.string(), status: z.enum(VERSION_STATUSES), versionNumber: z.number().nullable(),
  liveVersionId: z.string().nullable(), audience: z.enum(AUDIENCES).nullable(), replayed: z.boolean(),
}).strict();

const FileOut = z.object({ path: z.string(), text: z.string() }).strict();
const Finding = z.object({ file: z.string(), line: z.number(), rule: z.string(), level: z.enum(['block', 'warn']) }).strict();
export const LibraryTrackOut = z.object({
  kind: z.literal('library'), id: z.string(), itemId: z.string(), type: z.enum(LIBRARY_TYPES), name: z.string(), status: z.enum(VERSION_STATUSES),
  sha256: z.string(), submittedAt: z.string().nullable(), fromName: z.string().nullable(), fields: z.record(z.string(), z.string()),
  files: z.array(FileOut), check: z.object({ blocked: z.boolean(), findings: z.array(Finding) }).strict(), versionNumber: z.number().nullable(),
  audience: z.enum(AUDIENCES).nullable(), decidedAt: z.string().nullable(), note: z.string().nullable(), update: z.boolean(),
  expectedLiveVersionId: z.string().nullable(), audienceDefault: z.enum(AUDIENCES),
  live: z.object({ versionId: z.string(), versionNumber: z.number().nullable(), audience: z.enum(AUDIENCES).nullable(), sha256: z.string(),
    fields: z.record(z.string(), z.string()), files: z.array(FileOut) }).strict().nullable(),
}).strict();

router.post('/api/board/library/shares/:id/decide', libraryContext, handle('board_library_decide', async (req, res, ctx) => {
  const body = DecideBody.safeParse(req.body);
  if (!body.success) throw new LibraryInvalid('decision body');
  const who = req.board!;
  const out = await decideShare({
    decider: { email: who.email, isApprover: who.isApprover }, libraryApprovers: librarySettings().libraryApprovers,
    versionId: String(req.params.id), decision: body.data.decision, decisionKey: body.data.decisionKey, sha256: body.data.sha256,
    expectedLiveVersionId: body.data.expectedLiveVersionId, audience: body.data.audience ?? null, note: body.data.note ?? null,
  }, { correlationId: ctx.cid });
  libraryLog('info', 'board_library_decided', ctx.cid, ctx.started, 'success', { version_id: out.versionId, item_id: out.itemId,
    decision: body.data.decision, status: out.status, version_number: out.versionNumber, replayed: out.replayed });
  sendValidated(res, DecideOut, out, 'board_library_decide');
}));

// LB4.4 (M0 Q3 = B, C16, D2): pull one approved version. Only the Library approver (409 NotAllowed for everyone else,
// never 401 or 403 after sign-in). Logs ids, the outcome and the reason's LENGTH, never its text or an email.
router.post('/api/board/library/versions/:id/pull', libraryContext, handle('board_library_pull', async (req, res, ctx) => {
  const body = PullBody.safeParse(req.body);
  if (!body.success) throw new LibraryInvalid('pull body');
  const who = req.board!;
  const out = await pullVersion({ puller: { email: who.email, isApprover: who.isApprover }, libraryApprovers: librarySettings().libraryApprovers,
    versionId: String(req.params.id), pullKey: body.data.pullKey, sha256: body.data.sha256, reason: body.data.reason }, { correlationId: ctx.cid });
  libraryLog('info', 'board_library_pulled', ctx.cid, ctx.started, 'success', { version_id: out.versionId, item_id: out.itemId, outcome: out.outcome,
    live_version_id: out.liveVersionId, reason_length: body.data.reason.length, replayed: out.replayed });
  sendValidated(res, PullOut, out, 'board_library_pull');
}));

/** The Library tracker's handlers, for boardTrackRoutes.ts: context (cid, readiness), then the Library approver's view. */
export const libraryTrackHandlers = [libraryContext, handle('board_library_track', async (req: Request, res: Response, ctx) => {
  const track = await trackShare(req.board!, String(req.params.versionId));
  libraryLog('info', 'board_library_track', ctx.cid, ctx.started, 'success', { version_id: track.id, item_id: track.itemId,
    files: track.files.length, update: track.update });
  sendValidated(res, LibraryTrackOut, track, 'board_library_track');
})];

export default router;
