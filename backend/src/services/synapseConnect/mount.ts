import type { Express, Router } from 'express';
import { FLAGS } from '../../config/featureFlags';

/**
 * Mount guard for Synapse Connect (SC1.1). With ENABLE_SYNAPSE_CONNECT off, nothing is registered, so every
 * /api/ali/* and /api/admin/connect/* path falls through to the app's 404 (kit NF-1: "off means the routes do not
 * exist"). The routers themselves arrive in SC1.3 (admin) and SC2.1 (public); server.ts passes them here.
 *
 * Failure mode handled: FLAGS is read once at module load, so the flag changes only with a restart (the documented
 * flip is a restart deploy); `enabled` is injectable so tests cover both states.
 * Not handled: a router mounted elsewhere directly; the route-auth lint and SC1.3 / SC2.1 404 tests guard that.
 */
export interface SynapseConnectRouters {
  publicRouter?: Router;
  adminRouter?: Router;
}

export function mountSynapseConnect(
  app: Pick<Express, 'use'>,
  routers: SynapseConnectRouters,
  enabled: boolean = FLAGS.synapseConnect,
): { mounted: string[] } {
  if (!enabled) return { mounted: [] };
  const mounted: string[] = [];
  if (routers.publicRouter) { app.use(routers.publicRouter); mounted.push('public'); }
  if (routers.adminRouter) { app.use(routers.adminRouter); mounted.push('admin'); }
  return { mounted };
}
