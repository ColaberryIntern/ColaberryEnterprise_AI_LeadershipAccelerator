import type { Router } from 'express';
import { whenBrandContentEnabled } from '../../services/brandContent/flag';
import { brandContentProgramRoutes } from './brandContentProgramRoutes';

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
  }, env);
}
