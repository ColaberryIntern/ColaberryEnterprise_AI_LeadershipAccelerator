import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { requireAdmin, requireSection } from '../../middlewares/authMiddleware';
import { requireConnectOperator } from '../../services/synapseConnect/connectAccess';
import { correlationIdOf, logConnect, withCorrelationId } from '../../services/synapseConnect/connectLog';
import { sequelizeLeadSourceStore, type LeadSourceStore } from '../../services/synapseConnect/leadSourceStore';
import { createPack, defaultPackDeps, getPack, listPacks, PackError, updatePack, type PackDeps } from '../../services/solutionPacks/packService';
import { PACK_SLUG, PackValidationError } from '../../services/solutionPacks/packSchema';
import { flyerSheet, MAX_FLYERS } from '../../services/solutionPacks/packFlyer';
import { packUrl } from '../../services/solutionPacks/packUrls';
import { sequelizeKnowledgeStore, type KnowledgeStore } from '../../services/solutionPacks/packDemoStore';

/**
 * Solution Pack admin API (SP1.1, SP1.4). Same guards as the rest of /api/admin/connect: requireAdmin (401/403),
 * requireSection('synapse_connect') (403), requireConnectOperator (403); mounted inside createConnectAdminRouter, so
 * with ENABLE_SYNAPSE_CONNECT off every path here is a 404.
 *
 *   GET  /api/admin/connect/solution-packs                     every pack with its code count
 *   POST /api/admin/connect/solution-packs                     create (201); a taken slug is 409
 *   GET  /api/admin/connect/solution-packs/:slug               the whole record plus its codes and their URLs
 *   PUT  /api/admin/connect/solution-packs/:slug               replace the record (slug cannot change: 400)
 *   GET  /api/admin/connect/solution-packs/:slug/flyer?codes=  the flyer sheet (every code of the pack by default)
 *   POST /api/admin/connect/solution-packs/purge-demos         delete demo knowledge older than 30 days, now
 *
 * Bodies are validated whole by packSchema.SOLUTION_PACK; the 400 lists every issue (path: message).
 */
export const PACKS_ADMIN_BASE = '/api/admin/connect/solution-packs';
const MAX_SOURCES = 500;

const slugParam = z.object({ slug: z.string().regex(PACK_SLUG) }).strict();
const flyerQuery = z.object({
  codes: z.string().trim().max(MAX_FLYERS * 17).regex(/^[A-Za-z0-9,]*$/).optional()
    .transform((v) => (v ? v.split(',').map((c) => c.trim().toLowerCase()).filter(Boolean) : null)),
}).strict();

const STATUS: Record<PackError['errorClass'], number> = { NotFound: 404, SlugTaken: 409, SlugMismatch: 400 };
const failClass = (err: unknown): string => (err as { errorClass?: string })?.errorClass || (err as Error)?.name || 'UnknownError';

export interface SolutionPackAdminDeps { packs?: PackDeps; sources?: LeadSourceStore; knowledge?: KnowledgeStore }

export function createConnectSolutionPackRouter(deps: SolutionPackAdminDeps = {}): Router {
  const router = Router();
  const packs = deps.packs ?? defaultPackDeps;
  const sources = deps.sources ?? sequelizeLeadSourceStore;
  const knowledge = deps.knowledge ?? sequelizeKnowledgeStore;
  const guard = [withCorrelationId, requireAdmin, requireSection('synapse_connect'), requireConnectOperator];
  const packSources = async (packId: string) => (await sources.list(MAX_SOURCES)).filter((s) => s.solution_pack_id === packId);

  function fail(res: Response, event: string, err: unknown): void {
    if (err instanceof PackValidationError) { res.status(400).json({ error: 'The pack is not valid.', issues: err.issues, error_class: err.errorClass }); return; }
    if (err instanceof PackError) { res.status(STATUS[err.errorClass]).json({ error: err.message, error_class: err.errorClass }); return; }
    logConnect({ level: 'error', event, correlationId: correlationIdOf(res), outcome: 'failure', errorClass: failClass(err), context: { message: (err as Error)?.message?.slice(0, 200) } });
    if (!res.headersSent) res.status(500).json({ error: 'Something went wrong. Try again.' });
  }
  const slugOf = (req: Request, res: Response): string | null => {
    const p = slugParam.safeParse(req.params);
    if (!p.success) { res.status(400).json({ error: 'Invalid pack slug.' }); return null; }
    return p.data.slug;
  };

  router.get(PACKS_ADMIN_BASE, ...guard, async (_req: Request, res: Response) => {
    try {
      const [all, every] = await Promise.all([listPacks(packs), sources.list(MAX_SOURCES)]);
      res.setHeader('Cache-Control', 'private, no-store');
      res.json({ packs: all.map((p) => ({ slug: p.slug, industry: p.industry, status: p.status, card_label: p.names.card_label,
        codes: every.filter((s) => s.solution_pack_id === p.id).length, updated_at: p.updated_at })) });
    } catch (err) { fail(res, 'solution_pack_list_failed', err); }
  });

  router.post(`${PACKS_ADMIN_BASE}/purge-demos`, ...guard, async (_req: Request, res: Response) => {
    try {
      const purged = await knowledge.purgeExpired();
      logConnect({ level: 'info', event: 'pack_demo_knowledge_purged', correlationId: correlationIdOf(res), outcome: 'success', context: { purged, trigger: 'admin' } });
      res.json({ purged });
    } catch (err) { fail(res, 'pack_demo_purge_failed', err); }
  });

  router.post(PACKS_ADMIN_BASE, ...guard, async (req: Request, res: Response) => {
    try {
      const pack = await createPack(req.body, packs);
      logConnect({ level: 'info', event: 'solution_pack_created', correlationId: correlationIdOf(res), outcome: 'success', context: { slug: pack.slug, status: pack.status } });
      res.status(201).json({ pack });
    } catch (err) { fail(res, 'solution_pack_create_failed', err); }
  });

  router.get(`${PACKS_ADMIN_BASE}/:slug`, ...guard, async (req: Request, res: Response) => {
    const slug = slugOf(req, res);
    if (!slug) return;
    try {
      const pack = await getPack(slug, packs);
      const own = await packSources(pack.id);
      res.setHeader('Cache-Control', 'private, no-store');
      res.json({ pack, sources: own.map((s) => ({ id: s.id, code: s.code, name: s.name, area: s.area, url: packUrl(pack.slug, s.code) })) });
    } catch (err) { fail(res, 'solution_pack_get_failed', err); }
  });

  router.put(`${PACKS_ADMIN_BASE}/:slug`, ...guard, async (req: Request, res: Response) => {
    const slug = slugOf(req, res);
    if (!slug) return;
    try {
      const pack = await updatePack(slug, req.body, packs);
      logConnect({ level: 'info', event: 'solution_pack_updated', correlationId: correlationIdOf(res), outcome: 'success', context: { slug, status: pack.status } });
      res.json({ pack });
    } catch (err) { fail(res, 'solution_pack_update_failed', err); }
  });

  router.get(`${PACKS_ADMIN_BASE}/:slug/flyer`, ...guard, async (req: Request, res: Response) => {
    const slug = slugOf(req, res);
    if (!slug) return;
    const q = flyerQuery.safeParse(req.query);
    if (!q.success) { res.status(400).json({ error: 'codes is a comma-separated list of codes.' }); return; }
    try {
      const pack = await getPack(slug, packs);
      const sheet = await flyerSheet(pack, await packSources(pack.id), q.data.codes ?? null);
      res.setHeader('Cache-Control', 'private, no-store');
      res.json(sheet);
    } catch (err) { fail(res, 'solution_pack_flyer_failed', err); }
  });

  return router;
}
