import type { Router } from 'express';
import { brandContentActionRoutes } from '../brandContentActionRoutes';
import { defaultDecisionDeps } from '../../services/brandContent/actionTokenStore';
import { whenBrandContentEnabled } from '../../services/brandContent/flag';
import { brandContentProgramRoutes } from './brandContentProgramRoutes';
import { brandContentQueueRoutes } from './brandContentQueueRoutes';
import { boardBrandEngineRoutes } from '../board/boardBrandEngineRoutes';

/**
 * Mount the Brand Content Engine's admin routes, only while BRAND_CONTENT_ENGINE_ENABLED is on.
 * Off: nothing is mounted, one structured `brand_content_engine disabled` line is logged, and every
 * /api/admin/marketing/brand-content/* path falls through to the rest of the admin stack (404 with a
 * session, 401 without). Called from adminRoutes.ts in the marketing block, ABOVE the routers that
 * carry a bare router.use(requireAdmin), which is what makes that fall-through answer correctly.
 */
export function mountBrandContent(router: Router, env: NodeJS.ProcessEnv = process.env): boolean {
  return whenBrandContentEnabled('routes', () => {
    router.use(brandContentProgramRoutes());
    router.use(brandContentQueueRoutes()); // BE2.1
  }, env);
}

/**
 * The board side (BE2.1): the approval queue for SYNAPSE, only while the flag is on. Called from boardRoutes.ts
 * after requireBoard and before the Library routers (which end with their own 404). Off, /api/board/brand-engine/*
 * reaches the board's own 404 for a signed-in user, and 401 without a board token.
 */
export function mountBrandContentBoard(router: Router, env: NodeJS.ProcessEnv = process.env): boolean {
  return whenBrandContentEnabled('board_routes', () => {
    router.use(boardBrandEngineRoutes());
  }, env);
}

/**
 * The public email action links (BE4.1): GET/POST /api/content-action/:token, only while the flag is on. Called from
 * server.ts among the public routers, above adminRoutes (whose guard would 401 a link opened from an email). Off,
 * the path falls through to the app's 404 and a fourth `brand_content_engine disabled` line (surface public_routes)
 * is logged at boot.
 */
export const appUrlFromEnv = (env: NodeJS.ProcessEnv = process.env): string =>
  (env.FRONTEND_URL || 'https://enterprise.colaberry.ai').replace(/\/+$/, '');

export function mountBrandContentPublic(app: Pick<Router, 'use'>, env: NodeJS.ProcessEnv = process.env): boolean {
  return whenBrandContentEnabled('public_routes', () => {
    app.use(brandContentActionRoutes({ deps: defaultDecisionDeps, appUrl: () => appUrlFromEnv(env) }));
  }, env);
}
