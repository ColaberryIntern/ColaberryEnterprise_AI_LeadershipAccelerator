/**
 * Voice Studio knowledge base (AB3.2). None of these routes exist (404) unless VOICE_STUDIO_UI_ENABLED is on.
 * Reading is for any admin (like the rest of the console); every write is full-admin only and audited
 * (services/voice/knowledge/knowledgeStore.ts).
 *
 *   GET  /api/admin/voice-studio/knowledge/sources                      sources with their active entry counts
 *   POST /api/admin/voice-studio/knowledge/sources                      { key, name, brandSlug? }
 *   GET  /api/admin/voice-studio/knowledge/sources/:key/entries         entries, active first
 *   POST /api/admin/voice-studio/knowledge/sources/:key/entries         { title, content }
 *   POST /api/admin/voice-studio/knowledge/sources/:key/entries/:id     { title?, content?, status? }  edit or retire
 */
import { Router, type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import * as Auth from '../../middlewares/authMiddleware';
import { tapVoiceLog } from '../../services/voice/ops/opsMetrics';
import { loadVoiceConfig } from '../../services/voice/voiceConfig';
import type { knowledgeStore as Store } from '../../services/voice/knowledge/knowledgeStore';

export interface KnowledgeRouteDeps { enabled: () => boolean; store: () => typeof Store }
export const productionKnowledgeRouteDeps = (): KnowledgeRouteDeps => ({
  enabled: () => { const c = loadVoiceConfig(); return c.valid && c.VOICE_STUDIO_UI_ENABLED; },
  // eslint-disable-next-line @typescript-eslint/no-var-requires -- lazy: the store pulls the database in
  store: () => (require('../../services/voice/knowledge/knowledgeStore') as typeof import('../../services/voice/knowledge/knowledgeStore')).knowledgeStore,
});

const requireAdmin = (req: Request, res: Response, next: NextFunction): void => Auth.requireAdmin(req, res, next);
const requireFullAdmin = (req: Request, res: Response, next: NextFunction): void => {
  if (typeof Auth.requireFullAdmin !== 'function') { res.status(500).json({ error: 'AuthUnavailable' }); return; }
  Auth.requireFullAdmin(req, res, next);
};

const Key = z.string().regex(/^[a-z][a-z0-9_]{1,40}$/).refine((k) => k !== 'admissions_knowledge', 'admissions_knowledge is managed elsewhere');
const NewSource = z.object({ key: Key, name: z.string().trim().min(3).max(120), brandSlug: z.string().regex(/^[a-z0-9][a-z0-9-]{1,59}$/).default('colaberry') }).strict();
const NewEntry = z.object({ title: z.string().trim().min(3).max(200), content: z.string().trim().min(10).max(4000) }).strict();
const EntryChange = z.object({ title: z.string().trim().min(3).max(200).optional(), content: z.string().trim().min(10).max(4000).optional(), status: z.enum(['active', 'retired']).optional() })
  .strict().refine((c) => Object.keys(c).length > 0, 'nothing to change');
const issues = (e: z.ZodError) => e.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`);

export function buildVoiceStudioKnowledgeRouter(deps: () => KnowledgeRouteDeps = productionKnowledgeRouteDeps): Router {
  const router = Router();
  const gate = (_req: Request, _res: Response, next: NextFunction) => (deps().enabled() ? next() : next('router'));
  const actor = (req: Request): string => req.admin?.sub ?? '';
  const run = async (res: Response, event: string, fn: () => Promise<void>) => {
    try { await fn(); } catch (e) {
      const errorClass = (e as { name?: string })?.name || 'KnowledgeError';
      console.warn(JSON.stringify(tapVoiceLog({ level: 'error', service: 'voice-studio', event, outcome: 'failure', error_class: errorClass })));
      res.status(500).json({ error: errorClass });
    }
  };
  const P = '/api/admin/voice-studio/knowledge/sources';

  router.get(P, gate, requireAdmin, (_req, res) => run(res, 'voice_knowledge_sources_failed', async () => { res.json({ sources: await deps().store().listSources() }); }));

  router.post(P, gate, requireAdmin, requireFullAdmin, (req, res) => run(res, 'voice_knowledge_source_create_failed', async () => {
    const b = NewSource.safeParse(req.body ?? {});
    if (!b.success || !actor(req)) { res.status(400).json({ error: 'ValidationError', issues: b.success ? [] : issues(b.error) }); return; }
    const r = await deps().store().createSource(b.data, actor(req));
    res.status(r.created ? 201 : 200).json({ sourceKey: b.data.key, created: r.created });
  }));

  router.get(`${P}/:key/entries`, gate, requireAdmin, (req, res) => run(res, 'voice_knowledge_entries_failed', async () => {
    const k = Key.safeParse(req.params.key);
    if (!k.success) { res.status(400).json({ error: 'ValidationError' }); return; }
    if (!(await deps().store().sourceKeys()).has(k.data)) { res.status(404).json({ error: 'NotFound' }); return; }
    res.json({ entries: await deps().store().listEntries(k.data) });
  }));

  router.post(`${P}/:key/entries`, gate, requireAdmin, requireFullAdmin, (req, res) => run(res, 'voice_knowledge_entry_add_failed', async () => {
    const k = Key.safeParse(req.params.key);
    const b = NewEntry.safeParse(req.body ?? {});
    if (!k.success || !b.success || !actor(req)) { res.status(400).json({ error: 'ValidationError', issues: b.success ? [] : issues(b.error) }); return; }
    if (!(await deps().store().sourceKeys()).has(k.data)) { res.status(404).json({ error: 'NotFound' }); return; }
    // Idempotent: a repeat of the same answer returns the existing entry (200); another answer under a title
    // already in use is a conflict (edit that entry instead).
    const r = await deps().store().addEntry(k.data, b.data, actor(req));
    if (!r.created && !r.sameContent) { res.status(409).json({ error: 'EntryTitleTaken', id: r.id }); return; }
    res.status(r.created ? 201 : 200).json({ id: r.id, created: r.created });
  }));

  router.post(`${P}/:key/entries/:id`, gate, requireAdmin, requireFullAdmin, (req, res) => run(res, 'voice_knowledge_entry_change_failed', async () => {
    const k = Key.safeParse(req.params.key);
    const id = z.string().uuid().safeParse(req.params.id);
    const b = EntryChange.safeParse(req.body ?? {});
    if (!k.success || !id.success || !b.success || !actor(req)) { res.status(400).json({ error: 'ValidationError', issues: b.success ? [] : issues(b.error) }); return; }
    const ok = await deps().store().changeEntry(k.data, id.data, b.data, actor(req));
    if (ok === 'title_taken') { res.status(409).json({ error: 'EntryTitleTaken' }); return; }
    res.status(ok ? 200 : 404).json(ok ? { changed: true } : { error: 'NotFound' });
  }));

  return router;
}
