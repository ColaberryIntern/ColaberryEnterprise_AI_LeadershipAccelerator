import type { Router } from 'express';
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
