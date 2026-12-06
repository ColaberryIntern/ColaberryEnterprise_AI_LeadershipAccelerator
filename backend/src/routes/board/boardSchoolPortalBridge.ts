import { Router, type NextFunction, type Request, type Response } from 'express';
import jwt from 'jsonwebtoken';
import { env } from '../../config/env';
import { requireSchoolStudent } from './boardSchoolGuard';
import { matchBridge } from './schoolBridgeAllowlist';
import { logFailure } from '../campusRoutes';

/**
 * SYNAPSE School portal bridge (SE1.2, CC-20261205-sch1). `ALL /api/board/school/portal/<portal path>` runs the portal's
 * OWN route for the signed-in student, so SYNAPSE and the website can never disagree: the same validators, paywall and
 * content gates (423 card_locked, 422 watch_requirement), flags (timeline engine, community rooms, SBP), per-participant
 * limiters and response bodies, byte for byte. No portal logic is copied here.
 *
 * How:
 *   1. requireBoard (mounted before this router) resolved the board identity; requireSchoolStudent insists on `student`.
 *   2. matchBridge refuses anything off the allowlist or not in canonical form (schoolBridgeAllowlist.ts) with a 404.
 *   3. A 5-minute participant token is minted for the student's OWN enrollment, the same claims the website's magic link
 *      grants (signParticipantJwt, participantService.ts), never read_only, never anyone else's enrollment.
 *   4. req.url is rewritten to the rebuilt portal path (query string forwarded unchanged; req.query cleared so Express
 *      re-parses it) and the request is re-dispatched through the app. JSON bodies survive (express.json marks them
 *      parsed); multipart survives because no board middleware reads the stream before this router.
 *   5. If the portal route does not answer (calls next()), bridgedFallThrough (first in the board router) answers the
 *      board's own 404 before adminRoutes could; the app.handle callback restores req.url and is the last backstop
 *      (a logged 500 on error).
 *
 * Failure: a thrown error inside the portal handler is the portal's to answer (its error handlers run as on the website).
 * Not handled here: realtime transports (none exist; SYNAPSE polls).
 */
const router = Router();
export const BRIDGE_PREFIX = '/api/board/school/portal';
export const BRIDGE_TOKEN_TTL = '5m';

/** Set on a request while the portal runs it on the bridge's behalf. */
const BRIDGED = Symbol('schoolBridged');
const NOT_ANSWERED = { error: 'SYNAPSE School cannot open that page here.', error_class: 'NotAnswered' };

/**
 * Mounted FIRST in the board router. On the second pass the request walks the whole app; every bridged portal router is
 * mounted before boardRoutes (server.ts, asserted in the bridge test), so a portal handler that did not answer arrives
 * here next and is answered with the board's own 404, before adminRoutes' stray requireAdmin guards could answer 401
 * (which SYNAPSE would read as "signed out").
 */
export function bridgedFallThrough(req: Request, res: Response, next: NextFunction): void {
  if ((req as unknown as Record<symbol, boolean>)[BRIDGED]) { res.status(404).json(NOT_ANSWERED); return; }
  next();
}

type AppWithHandle = { handle(req: Request, res: Response, done: (err?: unknown) => void): void };

export function bridgeToken(email: string, student: { enrollmentId: string; cohortId: string | null }): string {
  return jwt.sign({ sub: student.enrollmentId, email, cohort_id: student.cohortId, role: 'participant' as const }, env.jwtSecret, { expiresIn: BRIDGE_TOKEN_TTL });
}

router.all(`${BRIDGE_PREFIX}/*`, requireSchoolStudent, (req: Request, res: Response, next: NextFunction) => {
  const raw = String(req.originalUrl || req.url);
  const q = raw.indexOf('?');
  const path = q === -1 ? raw : raw.slice(0, q);
  const query = q === -1 ? '' : raw.slice(q + 1);
  const target = path.startsWith(BRIDGE_PREFIX) ? matchBridge(req.method, path.slice(BRIDGE_PREFIX.length)) : null;
  if (!target) { res.status(404).json({ error: 'SYNAPSE School cannot open that page here.', error_class: 'NotBridged' }); return; }

  const before = req.url;
  req.url = query ? `${target}?${query}` : target;
  (req as unknown as { query?: unknown }).query = undefined;
  req.headers.authorization = `Bearer ${bridgeToken(req.board!.email, req.board!.student!)}`;
  // Re-dispatch runs the app's global middleware again; traceMiddleware honors an inbound x-trace-id, so carry this
  // request's id forward and the bridged portal call keeps ONE trace id end to end (break list B2).
  if (req.traceId) req.headers['x-trace-id'] = req.traceId;
  (req as unknown as Record<symbol, boolean>)[BRIDGED] = true;
  (req.app as unknown as AppWithHandle).handle(req, res, (err?: unknown) => {
    req.url = before;
    (req as unknown as Record<symbol, boolean>)[BRIDGED] = false;
    if (res.headersSent) return;
    if (err) { logFailure('board_school_bridge_failed', err); res.status(500).json({ error: 'SYNAPSE School could not do that just now. Try again in a minute.' }); return; }
    res.status(404).json(NOT_ANSWERED);
  });
  void next; // the bridge always answers; it never passes on to the board's own routes
});

export default router;
