import { Router, type Request, type Response } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { requireSchoolStudent } from './boardSchoolGuard';
import { ShareBody, LIBRARY_BODY_LIMIT } from './boardLibrarySchemas';
import { fail } from './boardRouteKit';
import { sendValidated } from '../campusRoutes';
import {
  decideGlobal, reverseGlobal, shareToSchool, summarize, sqlSchoolLibraryStore,
  type DeciderRole, type SchoolLibraryStore,
} from '../../services/board/schoolLibrary';
import type { BoardIdentity } from '../../services/board/boardIdentity';

/**
 * SYNAPSE School Library routes (SE1.6, CC-20261205-sch1). Mounted after requireBoard. Students act only as
 * req.board.student; deciders are a board approver or a mentor (mgmt_role 'mentor'), never a student.
 *
 *   POST /api/board/school/library/shares            student: share to the batch, or ask for Global. 422 Blocked with the
 *                                                    findings (rule, file, line; never the matched text) when the safety
 *                                                    check blocks; 409 IdempotencyConflict; 201 shared / 200 replayed
 *   GET  /api/board/school/library                   student: their batch's shares + everything Global-approved
 *   GET  /api/board/school/library/shares/:id        student: one visible share with its envelope + sha256 (to install);
 *                                                    404 when it is not theirs to see (another batch, withdrawn)
 *   GET  /api/board/school/library/pending           mentor or approver: Global requests waiting for a decision
 *   POST /api/board/school/library/shares/:id/decide mentor or approver: approve / reject, on the sha256 they read
 *   POST /api/board/school/library/shares/:id/reverse approver only: reverse a decision (approved leaves Global)
 *
 * 403 means "not allowed" and keeps the person signed in (SYNAPSE >= 1.42.0 signs out only on 401).
 * Failure: a store error is logged and answered 500 with one sentence (boardRouteKit.fail).
 */
const Id = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);
const Sha = z.string().regex(/^[0-9a-f]{64}$/);
const Note = z.string().max(500).optional();
export const SchoolShareBody = z.object({ idempotencyKey: ShareBody.shape.idempotencyKey, scope: z.enum(['batch', 'global']), share: ShareBody.shape.share }).strict();
export const DecideBody = z.object({ decision: z.enum(['approve', 'reject']), sha256: Sha, note: Note }).strict();
export const ReverseBody = z.object({ current: z.enum(['approved', 'rejected']), sha256: Sha, note: Note }).strict();

const Summary = z.object({ id: z.string(), type: z.string(), name: z.string(), by: z.string(), scope: z.enum(['batch', 'global']),
  globalStatus: z.enum(['none', 'pending', 'approved', 'rejected', 'reversed']), sha256: z.string(), createdAt: z.string() }).strict();
export const LibraryOut = z.object({ shares: z.array(Summary) }).strict();
export const ShareOut = z.object({ share: Summary, envelope: z.string() }).strict();
const Finding = z.object({ file: z.string(), line: z.number(), rule: z.string(), level: z.enum(['block', 'warn']) }).strict();
export const PendingOut = z.object({ shares: z.array(Summary.extend({ envelope: z.string(), warnings: z.array(Finding) })) }).strict();

export interface SchoolLibraryDeps {
  store: SchoolLibraryStore;
  /** 'approver' for a board approver, 'mentor' for staff whose mgmt_role is mentor, otherwise null. */
  deciderRole(identity: BoardIdentity): Promise<DeciderRole | null>;
}

export const sqlSchoolLibraryDeps: SchoolLibraryDeps = {
  store: sqlSchoolLibraryStore,
  async deciderRole(identity) {
    if (identity.isApprover) return 'approver';
    if (!identity.staff) return null;
    const { sqlIdentityDeps } = await import('../../services/board/boardIdentity');
    return (await sqlIdentityDeps.staffGrant(identity.email))?.role === 'mentor' ? 'mentor' : null;
  },
};

const bad = (res: Response, error: z.ZodError) => res.status(400).json({ error: 'That request is not in the expected shape.', error_class: 'ValidationError', issues: error.issues.length });
const notAllowed = (res: Response) => res.status(403).json({ error: 'Only a mentor or Ali can decide Global shares.', error_class: 'NotAllowed' });

export function schoolLibraryRoutes(deps: SchoolLibraryDeps = sqlSchoolLibraryDeps): Router {
  const r = Router();
  const P = '/api/board/school/library';
  // 20 shares an hour per student (keyed on the enrollment, never the IP: Cloudflare fronts every request).
  const shareLimit = rateLimit({ windowMs: 60 * 60 * 1000, max: 20, standardHeaders: true, legacyHeaders: false,
    keyGenerator: (req) => `school_share:${req.board?.student?.enrollmentId ?? req.board?.email ?? ''}`,
    handler: (_req, res) => { res.status(429).json({ error: 'You have shared a lot this hour. Try again later.', error_class: 'RateLimited' }); } });

  r.post(`${P}/shares`, requireSchoolStudent, shareLimit, async (req: Request, res: Response) => {
    if (Number(req.headers['content-length'] || 0) > LIBRARY_BODY_LIMIT) { res.status(413).json({ error: 'That share is too large to send.', error_class: 'TooLarge' }); return; }
    const b = SchoolShareBody.safeParse(req.body);
    if (!b.success) { bad(res, b.error); return; }
    try {
      const s = req.board!.student!;
      const out = await shareToSchool({ enrollmentId: s.enrollmentId, cohortId: s.cohortId, email: req.board!.email, name: req.board!.name || req.board!.email },
        b.data.share, b.data.scope, b.data.idempotencyKey, deps.store);
      if (out.kind === 'blocked') { res.status(422).json({ error: 'This share was blocked by the safety check. Remove the items listed and share again.', error_class: 'Blocked', findings: out.findings }); return; }
      if (out.kind === 'no_batch') { res.status(409).json({ error: 'You are not in a batch yet, so there is no one to share with.', error_class: 'NoBatch' }); return; }
      if (out.kind === 'conflict') { res.status(409).json({ error: 'That key was already used for a different share.', error_class: 'IdempotencyConflict' }); return; }
      res.status(out.replayed ? 200 : 201).json({ id: out.id, globalStatus: out.globalStatus, warnings: out.warnings, replayed: out.replayed });
    } catch (err) { fail(res, err, 'board_school_library_share_failed'); }
  });

  r.get(P, requireSchoolStudent, async (req: Request, res: Response) => {
    try {
      const rows = await deps.store.visible(req.board!.student!.cohortId);
      sendValidated(res, LibraryOut, { shares: rows.map(summarize) }, 'board_school_library');
    } catch (err) { fail(res, err, 'board_school_library_failed'); }
  });

  r.get(`${P}/pending`, async (req: Request, res: Response) => {
    try {
      if (!(await deps.deciderRole(req.board!))) { notAllowed(res); return; }
      const rows = await deps.store.pending();
      sendValidated(res, PendingOut, { shares: rows.map((row) => ({ ...summarize(row), envelope: row.envelope, warnings: row.check_result.findings.filter((f) => f.level === 'warn') })) }, 'board_school_library_pending');
    } catch (err) { fail(res, err, 'board_school_library_pending_failed'); }
  });

  r.get(`${P}/shares/:id`, requireSchoolStudent, async (req: Request, res: Response) => {
    const id = Id.safeParse(req.params.id);
    if (!id.success) { res.status(404).json({ error: 'That share is not in your Library.' }); return; }
    try {
      const row = await deps.store.visibleOne(id.data, req.board!.student!.cohortId);
      if (!row) { res.status(404).json({ error: 'That share is not in your Library.' }); return; }
      sendValidated(res, ShareOut, { share: summarize(row), envelope: row.envelope }, 'board_school_library_share');
    } catch (err) { fail(res, err, 'board_school_library_share_read_failed'); }
  });

  r.post(`${P}/shares/:id/decide`, async (req: Request, res: Response) => {
    const id = Id.safeParse(req.params.id);
    const b = DecideBody.safeParse(req.body);
    if (!id.success || !b.success) { if (b.success) res.status(404).json({ error: 'No such share.' }); else bad(res, b.error); return; }
    try {
      const out = await decideGlobal(id.data, await deps.deciderRole(req.board!), req.board!.email, b.data.decision, b.data.sha256, b.data.note ?? null, deps.store);
      if (out === 'not_allowed') { notAllowed(res); return; }
      if (out === 'stale') { res.status(409).json({ error: 'This share was already decided or changed since you read it. Reload and look again.', error_class: 'Stale' }); return; }
      res.json({ id: id.data, globalStatus: b.data.decision === 'approve' ? 'approved' : 'rejected' });
    } catch (err) { fail(res, err, 'board_school_library_decide_failed'); }
  });

  r.post(`${P}/shares/:id/reverse`, async (req: Request, res: Response) => {
    const id = Id.safeParse(req.params.id);
    const b = ReverseBody.safeParse(req.body);
    if (!id.success || !b.success) { if (b.success) res.status(404).json({ error: 'No such share.' }); else bad(res, b.error); return; }
    try {
      const role = await deps.deciderRole(req.board!);
      const out = await reverseGlobal(id.data, role, req.board!.email, b.data.current, b.data.sha256, b.data.note ?? null, deps.store);
      if (out === 'not_allowed') { res.status(403).json({ error: 'Only Ali can reverse a Global decision.', error_class: 'NotAllowed' }); return; }
      if (out === 'stale') { res.status(409).json({ error: 'This share changed since you read it. Reload and look again.', error_class: 'Stale' }); return; }
      res.json({ id: id.data, globalStatus: b.data.current === 'approved' ? 'reversed' : 'approved' });
    } catch (err) { fail(res, err, 'board_school_library_reverse_failed'); }
  });

  return r;
}

export default schoolLibraryRoutes();
