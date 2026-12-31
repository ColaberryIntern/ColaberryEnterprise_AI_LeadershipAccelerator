import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { requireAdmin, requireSection } from '../../middlewares/authMiddleware';
import { requireConnectOperator } from '../../services/synapseConnect/connectAccess';
import { correlationIdOf, logConnect, withCorrelationId } from '../../services/synapseConnect/connectLog';
import { PACK_SLUG } from '../../services/solutionPacks/packSchema';
import { packUrl } from '../../services/solutionPacks/packUrls';
import type { CommissionRecord } from '../../services/solutionPacks/partners/partnerLedgerStore';
import { moveCommission, recordCustomer } from '../../services/solutionPacks/partners/partnerLedger';
import { MOVE_RESULT, PARTNER_DETAIL, PARTNER_LIST, RECORD_RESULT, SOURCE_RESULT, type CommissionPlain } from '../../services/solutionPacks/partners/partnerContracts';
import { PartnerError } from '../../services/solutionPacks/partners/partnerRules';
import { ensurePartnerSource } from '../../services/solutionPacks/partners/partnerSources';
import { defaultPartnerDeps, listPartners, partnerDetail, type PartnerDeps } from '../../services/solutionPacks/partners/partnerView';
import { sendValidated } from '../campusRoutes';

/**
 * Solution Pack referral partners, admin side (SP2.2). Same guards as the rest of /api/admin/connect: requireAdmin
 * (401/403), requireSection('synapse_connect') (403), requireConnectOperator (403); mounted inside
 * createConnectAdminRouter, so with ENABLE_SYNAPSE_CONNECT off every path here is a 404.
 *
 *   GET  /api/admin/connect/partners?q=                      referral profiles with their pack code count
 *   GET  /api/admin/connect/partners/:profileId              links, QR, funnel, customers, commission months, totals
 *   POST /api/admin/connect/partners/:profileId/sources      { pack_slug } create the partner's code (201) or return it (200)
 *   POST /api/admin/connect/partners/customers               record a customer on a partner code; tops months up (201/200)
 *   POST /api/admin/connect/partners/commissions/:id/approve pending to approved (Ali)
 *   POST /api/admin/connect/partners/commissions/:id/paid    approved to paid (Ali). Nothing here moves money.
 */
export const PARTNERS_ADMIN_BASE = '/api/admin/connect/partners';

const profileParam = z.object({ profileId: z.string().uuid() }).strict();
const idParam = z.object({ id: z.string().uuid() }).strict();
const listQuery = z.object({ q: z.string().trim().max(120).optional() }).strict();
const sourceBody = z.object({ pack_slug: z.string().regex(PACK_SLUG) }).strict();

const STATUS: Record<PartnerError['errorClass'], number> = { ValidationError: 400, NotFound: 404, Conflict: 409, NotPackCommission: 409, InvalidTransition: 409 };

export const commissionPlain = (c: CommissionRecord): CommissionPlain => ({
  id: c.id, referral_id: c.referral_id, profile_id: c.profile_id, amount_cents: c.amount_cents, monthly_fee_cents: c.monthly_fee_cents,
  payment_status: c.payment_status, approved_at: c.approved_at ? new Date(c.approved_at).toISOString() : null,
  paid_at: c.paid_at ? new Date(c.paid_at).toISOString() : null, created_at: new Date(c.created_at).toISOString(),
});

export function createConnectPartnerRouter(deps: PartnerDeps = defaultPartnerDeps): Router {
  const router = Router();
  const guard = [withCorrelationId, requireAdmin, requireSection('synapse_connect'), requireConnectOperator];
  const log = (res: Response, event: string, context: Record<string, unknown>): void =>
    logConnect({ level: 'info', event, correlationId: correlationIdOf(res), outcome: 'success', context });

  function fail(res: Response, event: string, err: unknown): void {
    if (err instanceof PartnerError) { res.status(STATUS[err.errorClass]).json({ error: err.message, error_class: err.errorClass }); return; }
    const errorClass = (err as { errorClass?: string })?.errorClass || (err as Error)?.name || 'UnknownError';
    logConnect({ level: 'error', event, correlationId: correlationIdOf(res), outcome: 'failure', errorClass, context: { message: (err as Error)?.message?.slice(0, 200) } });
    if (!res.headersSent) res.status(500).json({ error: 'Something went wrong. Try again.' });
  }
  const parse = <T>(schema: z.ZodType<T>, value: unknown, res: Response, message: string): T | null => {
    const p = schema.safeParse(value);
    if (!p.success) { res.status(400).json({ error: message, error_class: 'ValidationError' }); return null; }
    return p.data;
  };

  router.get(PARTNERS_ADMIN_BASE, ...guard, async (req: Request, res: Response) => {
    const q = parse(listQuery, req.query, res, 'q is an optional search of up to 120 characters.');
    if (!q) return;
    try {
      res.setHeader('Cache-Control', 'private, no-store');
      sendValidated(res, PARTNER_LIST, { partners: await listPartners(q.q || null, deps) }, 'pack_partner_list');
    } catch (err) { fail(res, 'pack_partner_list_failed', err); }
  });

  router.post(`${PARTNERS_ADMIN_BASE}/customers`, ...guard, async (req: Request, res: Response) => {
    try {
      const r = await recordCustomer(req.body, deps);
      log(res, 'pack_partner_customer_recorded', { referral_id: r.customer.referral_id, pack_slug: r.customer.pack_slug, created: r.created, added: r.added });
      res.status(r.created ? 201 : 200);
      const { referral_id, pack_slug, source_slug, customer_name, monthly_fee_cents } = r.customer;
      sendValidated(res, RECORD_RESULT, { customer: { referral_id, pack_slug, source_slug, customer_name, monthly_fee_cents },
        created: r.created, added: r.added, months_recorded: r.commissions.length }, 'pack_partner_customer');
    } catch (err) { fail(res, 'pack_partner_customer_failed', err); }
  });

  for (const action of ['approve', 'paid'] as const) {
    router.post(`${PARTNERS_ADMIN_BASE}/commissions/:id/${action}`, ...guard, async (req: Request, res: Response) => {
      const p = parse(idParam, req.params, res, 'Invalid commission id.');
      if (!p) return;
      try {
        const r = await moveCommission(p.id, action, deps);
        if (r.changed) log(res, `pack_partner_commission_${action === 'approve' ? 'approved' : 'paid'}`, { commission_id: p.id, actor: req.admin?.email ?? null });
        sendValidated(res, MOVE_RESULT, { commission: commissionPlain(r.commission), changed: r.changed }, 'pack_partner_commission_move');
      } catch (err) { fail(res, 'pack_partner_commission_move_failed', err); }
    });
  }

  router.get(`${PARTNERS_ADMIN_BASE}/:profileId`, ...guard, async (req: Request, res: Response) => {
    const p = parse(profileParam, req.params, res, 'Invalid partner id.');
    if (!p) return;
    try {
      res.setHeader('Cache-Control', 'private, no-store');
      sendValidated(res, PARTNER_DETAIL, await partnerDetail(p.profileId, deps), 'pack_partner_detail');
    } catch (err) { fail(res, 'pack_partner_detail_failed', err); }
  });

  router.post(`${PARTNERS_ADMIN_BASE}/:profileId/sources`, ...guard, async (req: Request, res: Response) => {
    const p = parse(profileParam, req.params, res, 'Invalid partner id.');
    const b = p && parse(sourceBody, req.body, res, 'pack_slug is required.');
    if (!p || !b) return;
    try {
      const { source, created } = await ensurePartnerSource(p.profileId, b.pack_slug, deps);
      if (created) log(res, 'pack_partner_source_created', { source_id: source.id, pack_slug: b.pack_slug });
      res.status(created ? 201 : 200);
      sendValidated(res, SOURCE_RESULT, { source: { id: source.id, slug: source.slug, code: source.code, name: source.name,
        url: packUrl(b.pack_slug, source.code, deps.base) }, created }, 'pack_partner_source');
    } catch (err) { fail(res, 'pack_partner_source_failed', err); }
  });

  return router;
}
