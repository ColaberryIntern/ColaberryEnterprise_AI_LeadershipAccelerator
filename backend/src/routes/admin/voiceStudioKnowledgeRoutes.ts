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
 *   GET  /api/admin/voice-studio/knowledge/sources/:key/try?q=          what an agent's lookup finds for a caller's question
 *   POST /api/admin/voice-studio/knowledge/sources/:key/imports         { url }  read the website into DRAFTS (202)
 *   GET  /api/admin/voice-studio/knowledge/sources/:key/imports/latest  the newest import, drafts marked new/changed/same
 *   POST /api/admin/voice-studio/knowledge/sources/:key/imports/:id/apply  { draftIds }  approved drafts become entries
 */
import { Router, type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import * as Auth from '../../middlewares/authMiddleware';
import { tapVoiceLog } from '../../services/voice/ops/opsMetrics';
import { loadVoiceConfig } from '../../services/voice/voiceConfig';
import type { knowledgeStore as Store } from '../../services/voice/knowledge/knowledgeStore';
import type { siteImportStore as ImportStore } from '../../services/voice/knowledge/siteImportStore';
import { normalizeSiteUrl } from '../../services/enterpriseIntake/companySiteFetch';

export interface KnowledgeRouteDeps {
  enabled: () => boolean; store: () => typeof Store;
  imports: () => typeof ImportStore;
  /** Start the background read of an import (not awaited; it records its own outcome). */
  runImport: (id: string, url: string) => void;
}
type ImportModule = typeof import('../../services/voice/knowledge/siteImportStore');
// eslint-disable-next-line @typescript-eslint/no-var-requires -- lazy: the import store pulls the database and the model client in
const importModule = (): ImportModule => require('../../services/voice/knowledge/siteImportStore') as ImportModule;
export const productionKnowledgeRouteDeps = (): KnowledgeRouteDeps => ({
  enabled: () => { const c = loadVoiceConfig(); return c.valid && c.VOICE_STUDIO_UI_ENABLED; },
  // eslint-disable-next-line @typescript-eslint/no-var-requires -- lazy: the store pulls the database in
  store: () => (require('../../services/voice/knowledge/knowledgeStore') as typeof import('../../services/voice/knowledge/knowledgeStore')).knowledgeStore,
  imports: () => importModule().siteImportStore,
  runImport: (id, url) => {
    // eslint-disable-next-line @typescript-eslint/no-var-requires -- lazy, as above
    const { runSiteImport } = require('../../services/voice/knowledge/siteImportRun') as typeof import('../../services/voice/knowledge/siteImportRun');
    void runSiteImport(id, url, importModule().productionRunDeps());
  },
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
const NewImport = z.object({ url: z.string().trim().min(4).max(500) }).strict();
const ApplyImport = z.object({ draftIds: z.array(z.string().regex(/^[0-9a-f]{16}$/)).min(1).max(50) }).strict();
const TryQuestion = z.string().trim().min(3).max(300);
/** How many notes a call's lookup returns: the same number as MAX_NOTES in profiles/knowledgeTool.ts (a test pins it). */
export const TRY_LIMIT = 3;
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

  // Read-only: the same search the agent_knowledge tool runs on a call (active entries only, best first), so an
  // admin can see what the agent would find without placing a call.
  router.get(`${P}/:key/try`, gate, requireAdmin, (req, res) => run(res, 'voice_knowledge_try_failed', async () => {
    const k = Key.safeParse(req.params.key);
    const q = TryQuestion.safeParse(typeof req.query.q === 'string' ? req.query.q : '');
    if (!k.success || !q.success) { res.status(400).json({ error: 'ValidationError', issues: q.success ? [] : ['q: a question of 3 to 300 characters'] }); return; }
    if (!(await deps().store().sourceKeys()).has(k.data)) { res.status(404).json({ error: 'NotFound' }); return; }
    const found = await deps().store().search([k.data], q.data, TRY_LIMIT);
    res.json({ matches: found.map((e) => ({ id: e.id, title: e.title, content: e.content })) });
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

  router.post(`${P}/:key/imports`, gate, requireAdmin, requireFullAdmin, (req, res) => run(res, 'voice_knowledge_import_start_failed', async () => {
    const k = Key.safeParse(req.params.key);
    const b = NewImport.safeParse(req.body ?? {});
    const url = b.success ? normalizeSiteUrl(b.data.url) : null;
    if (!k.success || !b.success || !url || !actor(req)) { res.status(400).json({ error: 'ValidationError', issues: b.success ? (url ? [] : ['url: a public website address, like mavis.com']) : issues(b.error) }); return; }
    if (!(await deps().store().sourceKeys()).has(k.data)) { res.status(404).json({ error: 'NotFound' }); return; }
    // Idempotent: while this source has a run going, the same run comes back and no second read starts.
    const r = await deps().imports().start(k.data, url.toString(), actor(req));
    if (r.started) deps().runImport(r.id, url.toString());
    res.status(202).json({ importId: r.id, started: r.started });
  }));

  router.get(`${P}/:key/imports/latest`, gate, requireAdmin, (req, res) => run(res, 'voice_knowledge_import_read_failed', async () => {
    const k = Key.safeParse(req.params.key);
    if (!k.success) { res.status(400).json({ error: 'ValidationError' }); return; }
    if (!(await deps().store().sourceKeys()).has(k.data)) { res.status(404).json({ error: 'NotFound' }); return; }
    res.json({ import: await deps().imports().latest(k.data) });
  }));

  router.post(`${P}/:key/imports/:id/apply`, gate, requireAdmin, requireFullAdmin, (req, res) => run(res, 'voice_knowledge_import_apply_failed', async () => {
    const k = Key.safeParse(req.params.key);
    const id = z.string().uuid().safeParse(req.params.id);
    const b = ApplyImport.safeParse(req.body ?? {});
    if (!k.success || !id.success || !b.success || !actor(req)) { res.status(400).json({ error: 'ValidationError', issues: b.success ? [] : issues(b.error) }); return; }
    const r = await deps().imports().apply(k.data, id.data, b.data.draftIds, actor(req));
    if (r === 'not_ready') { res.status(409).json({ error: 'ImportNotReady' }); return; }
    res.json(r);
  }));

  return router;
}
