import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { isCoryAuthorizedIdentity, requireAdmin } from '../../middlewares/authMiddleware';
import { contextFromAdminRequest } from '../../modules/tenancy/adminScopeBridge';
import { hasPermission, requireBrandAccess, TenantAccessError } from '../../modules/tenancy/tenantAuthorization';
import { ProgramEditSchema } from '../../services/brandContent/programEdit';
import { sequelizeProgramStore, type ProgramStore, type ProgramView } from '../../services/brandContent/programStore';
import { pickBrandLinkedInAccount, reconnectVerdict, verdictLine, type AccountFacts } from '../../services/brandContent/linkedInHealth';
import { listBrandAccounts } from '../../services/brandContent/linkedInHealthJob';
import { isProgramProducer, producerIdsOf, roleConflict } from '../../services/brandContent/producerRule';

/**
 * The brand's content program (BE1.4, BCE-02, BCE-23).
 *
 *   GET /api/admin/marketing/brand-content/program?brandId=<uuid>          -> { program }
 *   PUT /api/admin/marketing/brand-content/program?brandId=<uuid>          -> { program, changed: [field] }
 *   GET /api/admin/marketing/brand-content/program/history?brandId=<uuid>  -> { history: [...] }
 *   GET /api/admin/marketing/brand-content/linkedin?brandId=<uuid>         -> { account, bound, choices, verdict, line } (BE1.5)
 *
 * Mounted only while BRAND_CONTENT_ENGINE_ENABLED is on (brandContentMount.ts).
 *
 * WHO (NF-3): Ali or a super_admin, or an admin whose tenancy grants brand.write on this brand.
 * tenant_memberships holds real rows (54 measured on production 2026-11-23), so an admin who is a
 * brand admin of this brand's tenant is let in by the second path; everyone else gets 403.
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

type Refusal = { status: number; error: string; errorClass: string };

/** The producer list's rules (BE6.2). Null: the edit may go ahead. */
export function producerEditRefusal(req: Request, program: ProgramView, edit: { producer_admin_ids?: string[]; approver_admin_id?: string | null }): Refusal | null {
  const admin: AdminPayload = (req as Request & { admin?: AdminPayload }).admin ?? {};
  const before = producerIdsOf(program);
  const producers = edit.producer_admin_ids ?? before;
  const approver = edit.approver_admin_id !== undefined ? edit.approver_admin_id : ((program.fields.approver_admin_id as string | null | undefined) ?? null);
  const listChanges = edit.producer_admin_ids !== undefined && JSON.stringify(edit.producer_admin_ids) !== JSON.stringify(before);
  if (listChanges) {
    const current = (program.fields.approver_admin_id as string | null | undefined) ?? null;
    const isAli = isCoryAuthorizedIdentity({ email: admin.email?.toLowerCase() });
    const isCurrent = !!current && !!admin.sub && admin.sub === current;
    if (!isAli && !isCurrent) return { status: 403, error: 'Only Ali or the current approver can change who produces this brand\'s videos', errorClass: 'NotApprover' };
  }
  if (!listChanges && edit.approver_admin_id === undefined) return null;
  const conflict = roleConflict(producers, approver, listChanges ? admin.sub ?? null : null);
  return conflict ? { status: 400, error: conflict, errorClass: 'RoleConflict' } : null;
}

export type AccountLister = (brandId: string) => Promise<AccountFacts[]>;

export function brandContentProgramRoutes(
  store: ProgramStore = sequelizeProgramStore,
  permitted: PermissionCheck = defaultPermission,
  listAccounts: AccountLister = listBrandAccounts,
  now: () => Date = () => new Date(),
): Router {
  const router = Router();

  /** Shared front half: brandId, program, permission. Answers and returns null on any refusal. */
  async function load(req: Request, res: Response): Promise<ProgramView | null> {
    const q = Query.safeParse(req.query);
    if (!q.success) { res.status(400).json({ error: 'brandId must be a UUID' }); return null; }
    const program = await store.getByBrand(q.data.brandId);
    if (!program) { res.status(404).json({ error: 'This brand has no content program' }); return null; }
    const admin: AdminPayload = (req as Request & { admin?: AdminPayload }).admin ?? {};
    // BE6.2 (grade note): a producer sees only briefs. Refused here before brand.write is even asked, so a producer
    // who is also a brand editor can neither read the program nor change its voice, grid or LinkedIn account.
    if (isProgramProducer(admin.sub, program)) {
      log('warn', 'brand_content_program_forbidden', { brand_id: program.brand_id, admin_id: admin.sub ?? null }, 'NotForProducers');
      res.status(403).json({ error: 'Producers see this brand\'s video briefs only, not its content program', error_class: 'NotForProducers' });
      return null;
    }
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
    // Who approves the brand's posts is not an ordinary edit (BE2.6 pre-deploy audit). Anyone who may
    // edit the program could otherwise name themselves approver and then pass the queue's approver
    // rule. Only Ali or the current approver may change it; Ali is matched by email, not by role, so
    // a super_admin is refused like any other editor.
    if (body.data.approver_admin_id !== undefined && body.data.approver_admin_id !== (program.fields.approver_admin_id ?? null)) {
      const admin: AdminPayload = (req as Request & { admin?: AdminPayload }).admin ?? {};
      const current = (program.fields.approver_admin_id as string | null | undefined) ?? null;
      const isAli = isCoryAuthorizedIdentity({ email: admin.email?.toLowerCase() });
      const isCurrent = !!current && !!admin.sub && admin.sub === current;
      if (!isAli && !isCurrent) {
        log('warn', 'brand_content_approver_change_refused', { brand_id: program.brand_id, admin_id: admin.sub ?? null }, 'NotApprover');
        res.status(403).json({ error: 'Only Ali or the current approver can change who approves this brand\'s posts', error_class: 'NotApprover' });
        return;
      }
    }
    // BE6.2: who produces the brand's videos is guarded like the approver. A producer sees every released script,
    // so only Ali or the current approver may change the list, and the approver can never be on it.
    const roleRefusal = producerEditRefusal(req, program, body.data);
    if (roleRefusal) {
      log('warn', 'brand_content_producer_change_refused', { brand_id: program.brand_id, error_class: roleRefusal.errorClass }, roleRefusal.errorClass);
      res.status(roleRefusal.status).json({ error: roleRefusal.error, error_class: roleRefusal.errorClass });
      return;
    }
    const bind = body.data.channel_account_id;
    if (bind) {
      const ok = pickBrandLinkedInAccount(program.brand_id, await listAccounts(program.brand_id), bind)?.id === bind;
      if (!ok) { res.status(400).json({ error: 'That account is not a live LinkedIn member account on this brand' }); return; }
    }
    const actor = (req as Request & { admin?: AdminPayload }).admin?.sub ?? null;
    const { program: updated, changed } = await store.applyEdit(program.id, body.data, actor);
    if (changed.length > 0) log('info', 'brand_content_program_edited', { brand_id: program.brand_id, program_id: program.id, admin_id: actor, changed });
    res.json({ program: updated, changed });
  }));

  router.get('/api/admin/marketing/brand-content/linkedin', requireAdmin, handle(async (req, res) => {
    const program = await load(req, res);
    if (!program) return;
    const all = await listAccounts(program.brand_id);
    const account = pickBrandLinkedInAccount(program.brand_id, all, (program.fields.channel_account_id as string | null) ?? null);
    const choices = all.filter((a) => pickBrandLinkedInAccount(program.brand_id, [a], a.id)?.id === a.id)
      .map((a) => ({ id: a.id, display_name: a.display_name }));
    const verdict = reconnectVerdict(account, now());
    res.json({
      account: account ? {
        id: account.id, display_name: account.display_name, status: account.status,
        connected_by: account.connected_by ?? null, access_token_expires_at: account.access_token_expires_at,
      } : null,
      bound: Boolean(account && account.id === program.fields.channel_account_id),
      choices,
      verdict,
      line: verdictLine(verdict, account?.display_name ?? 'LinkedIn member'),
    });
  }));

  return router;
}
