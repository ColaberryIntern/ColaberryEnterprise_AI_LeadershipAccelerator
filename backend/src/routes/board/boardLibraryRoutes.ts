import crypto from 'crypto';
import { Router, type NextFunction, type Request, type Response } from 'express';
import rateLimit, { ipKeyGenerator } from 'express-rate-limit';
import type { z } from 'zod';
import { libraryReady } from '../../boot/libraryBoot';
import { libraryAccessFor, type LibraryAccessResult } from '../../services/library/libraryAccessService';
import { LibraryRefused, listGlobal, myShares, readItem, withdrawShare, type LibraryErrorClass } from '../../services/library/libraryRead';
import { DAILY_SHARE_LIMIT, sharesToday, submitLibraryShare } from '../../services/library/librarySubmit';
import { LibraryConflict, LibraryInvalid, LibraryNotFound } from '../../services/library/libraryTypes';
import { sendValidated } from '../campusRoutes';
import { ErrorOut, ItemOut, ItemsOut, ItemsQuery, LIBRARY_BODY_LIMIT, LibraryMeOut, MySharesOut, ShareBody, SubmitOut, WithdrawOut } from './boardLibrarySchemas';

/**
 * The Shared Library on the board (LB2.4, CC-20261201-hn2n). Mounted in boardRoutes.ts AFTER requireBoard (so every route
 * here has a signed-in board person) and BEFORE the board's error and 404 handlers.
 *
 *   POST /api/board/library/shares                 submit a share (librarySubmit.ts: own check, lock, key, daily limit)
 *   GET  /api/board/library/shares/mine            the person's own shares only (C18), with why one was sent back or rejected
 *   POST /api/board/library/shares/:id/withdraw    take back one's own waiting share
 *   GET  /api/board/library/items?type=&page=      Global, 50 a page, the live version's audience inside the query (C8)
 *   GET  /api/board/library/items/:id              one item's live version; hidden and missing are the same 404
 *   GET  /api/board/library/me                     role, whether the Library is open to them, and today's share count
 *
 * Answers (C10: after sign-in, never 401 or 403, because the board signs people out on a 403):
 *   400 Invalid / ShareBlocked    malformed input; the server's safety check blocked the share (files, lines, rule codes only)
 *   400 FieldsMissing / NameInvalid  a required field is empty; a prompt name is not one line of 1 to 80 characters
 *   409 NameTaken / NameChanged   a name another item you can see lists (at send or approval); an update renamed its item
 *   404 NotFound                  hidden or missing, one identical body
 *   409 <error_class>             not allowed: LibraryClosed, NotWaiting, IdempotencyConflict, NotAllowed, ...
 *   413 TooLarge                  the body is over LIBRARY_BODY_LIMIT, refused from its Content-Length
 *   429 DailyLimit                the sixth share in one Central day
 *   429 TooFast                   more than the per-minute limit of Library requests for one board session
 *   503 LibraryUnavailable        a Library table, index, rule or trigger is missing (libraryBoot readiness); the rest of
 *                                 the board keeps working
 *   503 LibraryBusy               a lock or statement timed out, or no database connection was free
 *   500 LibraryFailed             anything else
 * Every request has a correlation id (X-Correlation-ID, made here when the board sends none or a malformed one), sent back
 * in the header and in every error body. Logs are one JSON line each: ids, counts, error classes and SQL codes, never item
 * text, error messages (which can hold values) or emails.
 */
const router = Router();
const LIBRARY = '/api/board/library';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type LogContext = Record<string, string | number | boolean | null>;
export function libraryLog(level: 'info' | 'warn' | 'error', event: string, cid: string, started: number, outcome: 'success' | 'failure',
  context: LogContext = {}, errorClass?: string): void {
  const line = JSON.stringify({ timestamp: new Date().toISOString(), level, service: 'backend', event, correlation_id: cid,
    duration_ms: Date.now() - started, outcome, ...(errorClass ? { error_class: errorClass } : {}), context });
  (level === 'info' ? console.log : level === 'warn' ? console.warn : console.error)(line);
}

const cidOf = (res: Response): string => String(res.locals.libraryCid ?? '');

export function refuse(res: Response, status: number, errorClass: LibraryErrorClass, error: string, extra: Partial<z.infer<typeof ErrorOut>> = {}): void {
  res.status(status);
  sendValidated(res, ErrorOut, { error, error_class: errorClass, correlationId: cidOf(res), ...extra }, 'board_library_error');
}

export const NOT_FOUND = 'Not found. It may have been removed, or it is not shared with you.';
const SQL_UNAVAILABLE = new Set(['42P01', '42703', '42883', '42704']);
const SQL_BUSY = new Set(['55P03', '57014', '40001', '40P01', '53300']);

/** Refusals that are the sender's input (400) and the two limits (429); every other refusal is 409. */
const BAD_REQUEST = new Set<LibraryErrorClass>(['ShareBlocked', 'FieldsMissing', 'NameInvalid']);
const TOO_MANY = new Set<LibraryErrorClass>(['DailyLimit', 'TooFast']);
type Answer = { status: number; errorClass: LibraryErrorClass; error: string; extra?: Partial<z.infer<typeof ErrorOut>>; sqlCode?: string; name?: string };
/** Turns anything thrown into one answer. Reads only classes, codes and fixed fields: never an error message. */
export function answerFor(err: unknown): Answer {
  if (err instanceof LibraryRefused) {
    const status = BAD_REQUEST.has(err.errorClass) ? 400 : TOO_MANY.has(err.errorClass) ? 429 : 409;
    const d = err.detail as { findings?: z.infer<typeof ErrorOut>['findings']; limit?: number; resetsAt?: string; lastChangeNumber?: number };
    return { status, errorClass: err.errorClass, error: err.message, extra: { findings: d.findings, limit: d.limit, resetsAt: d.resetsAt, lastChangeNumber: d.lastChangeNumber } };
  }
  if (err instanceof LibraryConflict) return { status: 409, errorClass: err.errorClass, error: err.message };
  if (err instanceof LibraryInvalid) return { status: 400, errorClass: 'Invalid', error: 'That share is not complete or not valid.' };
  if (err instanceof LibraryNotFound) return { status: 404, errorClass: 'NotFound', error: NOT_FOUND };
  const e = (typeof err === 'object' && err !== null ? err : {}) as { name?: unknown; code?: unknown; parent?: { code?: unknown }; original?: { code?: unknown } };
  const sqlCode = String(e.parent?.code ?? e.original?.code ?? e.code ?? '').slice(0, 8);
  const name = typeof e.name === 'string' ? e.name.slice(0, 60) : 'UnknownError';
  if (SQL_UNAVAILABLE.has(sqlCode)) return { status: 503, errorClass: 'LibraryUnavailable', error: 'The Library is not available just now. The rest of the board still works.', sqlCode, name };
  if (SQL_BUSY.has(sqlCode) || /^SequelizeConnection/.test(name)) return { status: 503, errorClass: 'LibraryBusy', error: 'The Library is busy. Try again in a minute.', sqlCode, name };
  return { status: 500, errorClass: 'LibraryFailed', error: 'The Library could not do that just now. Try again in a minute.', sqlCode, name };
}

type Work = (req: Request, res: Response, ctx: { cid: string; started: number }) => Promise<void>;
export function handle(event: string, work: Work) {
  return async (req: Request, res: Response): Promise<void> => {
    const cid = cidOf(res);
    const started = Date.now();
    try {
      await work(req, res, { cid, started });
    } catch (err) {
      const a = answerFor(err);
      const level = a.status >= 500 ? 'error' : 'warn';
      libraryLog(level, `${event}_refused`, cid, started, 'failure', { status: a.status, ...(a.sqlCode ? { sql_code: a.sqlCode } : {}),
        ...(a.name ? { error_name: a.name } : {}) }, a.errorClass);
      if (!res.headersSent) refuse(res, a.status, a.errorClass, a.error, a.extra);
    }
  };
}

/** The person's Library access, or 409 LibraryClosed when the gate (BOARD_LIBRARY_AUDIENCE) does not let them in. */
async function openFor(req: Request): Promise<LibraryAccessResult> {
  const access = await libraryAccessFor(req.board!);
  if (!access.canUse) throw new LibraryRefused('LibraryClosed', 'The shared Library is not open to you yet.');
  return access;
}

/** The board's X-Correlation-ID when it is a UUID, else a new one; kept on res.locals and sent back in the header. */
function assignCorrelationId(req: Request, res: Response): string {
  const sent = req.get('X-Correlation-ID');
  res.locals.libraryCid = sent && UUID.test(sent) ? sent.toLowerCase() : crypto.randomUUID();
  res.set('X-Correlation-ID', res.locals.libraryCid);
  return res.locals.libraryCid;
}

/** Tool-standard G7: the per-minute ceiling for one board session. BOARD_LIBRARY_RATE_LIMIT overrides it (read per request). */
export const LIBRARY_RATE_LIMIT = 120;
export const libraryRateLimitMax = (): number => {
  const set = Number(process.env.BOARD_LIBRARY_RATE_LIMIT);
  return Number.isInteger(set) && set > 0 ? set : LIBRARY_RATE_LIMIT;
};
/**
 * Tool-standard G7: at most libraryRateLimitMax() Library requests a minute per board session (the tracker included).
 * Mounted in boardRoutes.ts after requireBoard, so req.board is set; an unsigned request (never reaches here) would fall
 * back to the address. It runs BEFORE libraryContext, so it assigns the correlation id itself. Memory store: one
 * backend container, so the count is per process and restarts at zero on a deploy (accepted: it is a brake, not a quota).
 */
export const libraryRateLimit = rateLimit({
  windowMs: 60_000,
  limit: () => libraryRateLimitMax(),
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => (req.board?.sessionId ? `board:${req.board.sessionId}` : `ip:${ipKeyGenerator(req.ip ?? '')}`),
  handler: (req, res) => {
    const cid = assignCorrelationId(req, res);
    libraryLog('warn', 'board_library_too_fast', cid, Date.now(), 'failure', { path: req.path.slice(0, 80), limit: libraryRateLimitMax() }, 'TooFast');
    refuse(res, 429, 'TooFast', 'Too many Library requests in one minute. Wait a minute and try again.');
  },
});

/**
 * Every Library request: a correlation id, then readiness (503 when a Library object is missing), before anything else.
 * Exported for the LB2.5 routes outside this router (decisions and the Library tracker), which apply it per route.
 */
export function libraryContext(req: Request, res: Response, next: NextFunction): void {
  assignCorrelationId(req, res);
  if (!libraryReady()) {
    libraryLog('warn', 'board_library_unavailable', res.locals.libraryCid, Date.now(), 'failure', { path: req.path.slice(0, 80) }, 'LibraryUnavailable');
    refuse(res, 503, 'LibraryUnavailable', 'The Library is not available just now. The rest of the board still works.');
    return;
  }
  next();
}
router.use(LIBRARY, libraryContext);

router.post(`${LIBRARY}/shares`, handle('board_library_submit', async (req, res, ctx) => {
  // Size first, from the header: an oversized body is refused before its content is looked at (T14).
  const length = Number(req.get('content-length') || 0);
  if (length > LIBRARY_BODY_LIMIT) { refuse(res, 413, 'TooLarge', 'That share is too large to send.', { limit: LIBRARY_BODY_LIMIT }); return; }
  const body = ShareBody.safeParse(req.body);
  if (!body.success) throw new LibraryInvalid('share body');
  const access = await openFor(req);
  const { share, idempotencyKey, itemId } = body.data;
  const out = await submitLibraryShare({ email: req.board!.email, audiences: access.audiences, idempotencyKey, itemId: itemId ?? null, share });
  libraryLog('info', 'board_library_submitted', ctx.cid, ctx.started, 'success', { item_id: out.itemId, version_id: out.versionId,
    replayed: out.replayed, files: share.files.length, warnings: out.check.findings.length, shares_today: out.sharesToday });
  res.status(out.replayed ? 200 : 201);
  sendValidated(res, SubmitOut, { itemId: out.itemId, versionId: out.versionId, sha256: out.sha256, status: out.status, replayed: out.replayed,
    check: out.check, sharesToday: out.sharesToday, dailyLimit: DAILY_SHARE_LIMIT, resetsAt: out.resetsAt }, 'board_library_submit');
}));

router.get(`${LIBRARY}/shares/mine`, handle('board_library_mine', async (req, res, ctx) => {
  await openFor(req);
  const shares = await myShares(req.board!.email);
  libraryLog('info', 'board_library_mine', ctx.cid, ctx.started, 'success', { shares: shares.length });
  sendValidated(res, MySharesOut, { shares }, 'board_library_mine');
}));

router.post(`${LIBRARY}/shares/:id/withdraw`, handle('board_library_withdraw', async (req, res, ctx) => {
  await openFor(req);
  const out = await withdrawShare(req.board!.email, String(req.params.id));
  libraryLog('info', 'board_library_withdrawn', ctx.cid, ctx.started, 'success', { version_id: out.id, replayed: out.replayed });
  sendValidated(res, WithdrawOut, out, 'board_library_withdraw');
}));

router.get(`${LIBRARY}/items`, handle('board_library_items', async (req, res, ctx) => {
  const q = ItemsQuery.safeParse(req.query);
  if (!q.success) throw new LibraryInvalid('items query');
  const access = await openFor(req);
  const page = await listGlobal({ email: req.board!.email, audiences: access.audiences }, { type: q.data.type ?? null, page: q.data.page ?? 1 });
  libraryLog('info', 'board_library_items', ctx.cid, ctx.started, 'success', { page: page.page, items: page.items.length, total: page.total });
  sendValidated(res, ItemsOut, page, 'board_library_items');
}));

router.get(`${LIBRARY}/items/:id`, handle('board_library_item', async (req, res, ctx) => {
  const access = await openFor(req);
  const item = await readItem({ audiences: access.audiences }, String(req.params.id));
  libraryLog('info', 'board_library_item', ctx.cid, ctx.started, 'success', { item_id: item.id, version_id: item.versionId, files: item.files.length });
  sendValidated(res, ItemOut, item, 'board_library_item');
}));

router.get(`${LIBRARY}/me`, handle('board_library_me', async (req, res, ctx) => {
  const access = await libraryAccessFor(req.board!);
  const today = await sharesToday(req.board!.email);
  libraryLog('info', 'board_library_me', ctx.cid, ctx.started, 'success', { role: access.role, can_use: access.canUse });
  sendValidated(res, LibraryMeOut, { role: access.role, canUse: access.canUse, audiences: access.audiences, dailyLimit: DAILY_SHARE_LIMIT,
    sharesToday: today.count, resetsAt: today.resetsAt }, 'board_library_me');
}));

// An unknown Library path is the same 404 as a hidden item, with the error class and correlation id.
router.use(LIBRARY, (_req: Request, res: Response) => { refuse(res, 404, 'NotFound', NOT_FOUND); });

export default router;
