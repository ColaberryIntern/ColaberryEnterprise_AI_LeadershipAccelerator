/**
 * Public email action links (BE4.1, BCE-21): GET and POST /api/content-action/:token. No session: the token is the
 * credential, so it is checked for shape before anything reads the database, rate-limited per IP, and never logged.
 * Under /api/ so nginx sends it to the backend (a bare /content-action/ path would land on the frontend app).
 *
 *   GET   inspectActionToken: shows the confirm page. Changes nothing (mail scanners open links on their own).
 *   POST  decideActionToken: the page's button. Approve or skip through the BE2.1 approval queue.
 *
 * Every response: no-store (a cached confirm page could be replayed from a shared cache), no-referrer (the token is
 * in the URL), noindex. Mounted only while BRAND_CONTENT_ENGINE_ENABLED is on (brandContentMount.ts).
 */
import { Router, type Request, type Response } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { decideActionToken, inspectActionToken, type DecisionDeps } from '../services/brandContent/actionTokens';
import { confirmPageHtml, resultPageHtml, STATUS_CODE } from '../services/brandContent/actionPage';

export const ACTION_PATH = '/api/content-action/:token';
const params = z.object({ token: z.string().min(1).max(128) }).strict();

export interface ActionRouteOptions {
  deps: () => DecisionDeps;
  appUrl: () => string;
  now?: () => Date;
  /** Requests per IP per minute, GET and POST together. */
  perMinute?: number;
}

function send(res: Response, code: number, html: string): void {
  res.status(code)
    .set({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex, nofollow', 'Content-Type': 'text/html; charset=utf-8' })
    .send(html);
}

function failPage(res: Response, appUrl: string, e: unknown): void {
  const errorClass = (e as Error)?.name || 'UpstreamUnavailable';
  console.error(JSON.stringify({ timestamp: new Date().toISOString(), level: 'error', service: 'backend', event: 'brand_action_route_failed', outcome: 'failure', error_class: errorClass }));
  send(res, 500, resultPageHtml({ status: 'failed', message: 'Something went wrong on our side.', errorClass }, appUrl));
}

export function brandContentActionRoutes(opts: ActionRouteOptions): Router {
  const router = Router();
  const now = opts.now ?? (() => new Date());
  const limiter = rateLimit({ windowMs: 60_000, max: opts.perMinute ?? 30, standardHeaders: true, legacyHeaders: false });

  router.get(ACTION_PATH, limiter, async (req: Request, res: Response) => {
    const p = params.safeParse(req.params);
    const appUrl = opts.appUrl();
    if (!p.success) return send(res, 400, confirmPageHtml({ status: 'unknown', action: null, revision: null, currentRevision: null, brandId: null, outcome: null }, appUrl));
    try {
      const view = await inspectActionToken(p.data.token, opts.deps(), now());
      return send(res, STATUS_CODE[view.status] ?? 200, confirmPageHtml(view, appUrl));
    } catch (e) {
      return failPage(res, appUrl, e);
    }
  });

  router.post(ACTION_PATH, limiter, async (req: Request, res: Response) => {
    const p = params.safeParse(req.params);
    const appUrl = opts.appUrl();
    if (!p.success) return send(res, 400, confirmPageHtml({ status: 'unknown', action: null, revision: null, currentRevision: null, brandId: null, outcome: null }, appUrl));
    try {
      const r = await decideActionToken(p.data.token, opts.deps(), now());
      const code = r.status === 'done' ? 200 : STATUS_CODE[r.status] ?? 409;
      return send(res, code, resultPageHtml(r, appUrl));
    } catch (e) {
      return failPage(res, appUrl, e);
    }
  });

  return router;
}
