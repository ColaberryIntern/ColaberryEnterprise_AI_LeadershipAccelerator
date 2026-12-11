import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { isCoryAuthorizedIdentity, requireAdmin } from '../../middlewares/authMiddleware';
import { contextFromAdminRequest } from '../../modules/tenancy/adminScopeBridge';
import { hasPermission, requireBrandAccess, TenantAccessError } from '../../modules/tenancy/tenantAuthorization';
import { diffProgram, ProgramEditSchema } from '../../services/brandContent/programEdit';
import { sequelizeProgramStore, type ProgramStore, type ProgramView } from '../../services/brandContent/programStore';

/**
 * The brand's content program (BE1.4, BCE-02, BCE-23).
 *
 *   GET /api/admin/marketing/brand-content/program?brandId=<uuid>          -> { program }
 *   PUT /api/admin/marketing/brand-content/program?brandId=<uuid>          -> { program, changed: [field] }
 *   GET /api/admin/marketing/brand-content/program/history?brandId=<uuid>  -> { history: [...] }
 *
 * Mounted only while BRAND_CONTENT_ENGINE_ENABLED is on (brandContentMount.ts).
 *
 * WHO (NF-3): Ali or a super_admin, or an admin whose tenancy grants brand.write on this brand.
 * tenant_memberships is empty today, so in practice that is Ali and super_admins; the second path
 * starts working the day memberships are granted, with no change here.
 *
 * Order of answers: 401 no session, 403 not an admin (requireAdmin), 400 bad brandId or body,
 * 404 no program for the brand, 403 not permitted on this brand. An edit that changes nothing
 * writes no history row and answers 200 with changed: [] (idempotent PUT).
 */

const BASE = '/api/admin/marketing/brand-content/program';
const Query = z.object({ brandId: z.string().uuid() });

type AdminPayload = { sub?: string; email?: string; role?: string };
export type PermissionCheck = (admin: AdminPayload, program: ProgramView) => Promise<boolean>;

export const defaultPermission: PermissionCheck = async (admin, program) => {
  if (isCoryAuthorizedIdentity(admin)) return true;
  try {
    const ctx = await contextFromAdminRequest({ id: admin.sub, email: admin.email, role: admin.role }, { requestedBrandId: program.brand_id });
    requireBrandAccess(ctx, program.tenant_id, program.brand_id);
    return hasPermission(ctx, 'brand.write');
  } catch (err) {
    if (err instanceof TenantAccessError) return false;
    throw err;
  }
};

function log(level: 'info' | 'warn' | 'error', event: string, context: Record<string, unknown>, errorClass?: string): void {
  const line = JSON.stringify({
    timestamp: new Date().toISOString(), level, service: 'brand_content', event,
    outcome: level === 'error' ? 'failure' : 'success', ...(errorClass ? { error_class: errorClass } : {}), context,
  });
  if (level === 'error') console.error(line); else console.log(line);
}

export function brandContentProgramRoutes(store: ProgramStore = sequelizeProgramStore, permitted: PermissionCheck = defaultPermission): Router {
  const router = Router();

  /** Shared front half: brandId, program, permission. Answers and returns null on any refusal. */
  async function load(req: Request, res: Response): Promise<ProgramView | null> {
    const q = Query.safeParse(req.query);
    if (!q.success) { res.status(400).json({ error: 'brandId must be a UUID' }); return null; }
    const program = await store.getByBrand(q.data.brandId);
    if (!program) { res.status(404).json({ error: 'This brand has no content program' }); return null; }
    const admin: AdminPayload = (req as Request & { admin?: AdminPayload }).admin ?? {};
    if (!(await permitted(admin, program))) {
      log('warn', 'brand_content_program_forbidden', { brand_id: program.brand_id, admin_id: admin.sub ?? null }, 'AuthorizationError');
      res.status(403).json({ error: 'Only Ali or a brand admin of this brand can see or change its content program' });
      return null;
    }
    return program;
  }

  const handle = (fn: (req: Request, res: Response) => Promise<void>) => (req: Request, res: Response) => {
    fn(req, res).catch((err: Error) => {
      log('error', 'brand_content_program_failed', { path: req.path, message: err?.message }, err?.name ?? 'Error');
      if (!res.headersSent) res.status(500).json({ error: 'Could not load or save the content program' });
    });
  };

  router.get(BASE, requireAdmin, handle(async (req, res) => {
    const program = await load(req, res);
    if (program) res.json({ program });
  }));

  router.get(`${BASE}/history`, requireAdmin, handle(async (req, res) => {
    const program = await load(req, res);
    if (program) res.json({ history: await store.history(program.id, 50) });
  }));

  router.put(BASE, requireAdmin, handle(async (req, res) => {
    const program = await load(req, res);
    if (!program) return;
    const body = ProgramEditSchema.safeParse(req.body);
    if (!body.success) {
      res.status(400).json({ error: 'Invalid content program edit', issues: body.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })) });
      return;
    }
    const diff = diffProgram(program.fields, body.data);
    const changed = Object.keys(diff);
    if (changed.length === 0) { res.json({ program, changed }); return; }
    const actor = (req as Request & { admin?: AdminPayload }).admin?.sub ?? null;
    const updated = await store.applyEdit(program.id, body.data, actor, diff);
    log('info', 'brand_content_program_edited', { brand_id: program.brand_id, program_id: program.id, admin_id: actor, changed });
    res.json({ program: updated, changed });
  }));

  return router;
}
