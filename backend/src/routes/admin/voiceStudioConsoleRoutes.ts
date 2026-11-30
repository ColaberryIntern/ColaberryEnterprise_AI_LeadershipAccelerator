/**
 * Voice Studio console API (VS3.3): Overview and Agents. None of these routes exist (404) unless
 * VOICE_STUDIO_UI_ENABLED is on, and none of them places a call.
 *
 *   GET  /api/admin/voice-studio/overview?days=7&mode=live|test     KPIs with provenance + denominators
 *   GET  /api/admin/voice-studio/agents                              agent cards
 *   POST /api/admin/voice-studio/agents                              AB1.1: create an agent + first DRAFT (full admin)
 *   POST /api/admin/voice-studio/agents/:profileId/clone             AB1.4: a new agent whose first DRAFT copies this one (full admin)
 *   GET  /api/admin/voice-studio/agents/:profileId/versions          versions (newest first)
 *   POST /api/admin/voice-studio/agents/:profileId/versions          save a DRAFT (idempotent on content)
 *   POST /api/admin/voice-studio/agents/:profileId/validate          dry check of content: schema, rendered
 *                                                                    preview, effective tools. Writes nothing.
 *   POST /api/admin/voice-studio/versions/:versionId/:action         approve | publish | retire
 *
 * Auth: requireAdmin on every route (route-auth lint). approve/publish/retire additionally need
 * requireFullAdmin: a scoped staff role (mentor, support, organizer) also carries role 'admin', so
 * requireAdmin alone would let it publish what a phone agent says. Author and approver must differ
 * (four eyes, enforced in versionContent.transition).
 */
import { tapVoiceLog } from '../../services/voice/ops/opsMetrics';
import { Router, type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import * as Auth from '../../middlewares/authMiddleware';
import { loadVoiceConfig } from '../../services/voice/voiceConfig';
import { computeOverview } from '../../services/voice/studio/overviewMetrics';
import * as Q from '../../services/voice/studio/studioQueries';
import * as Store from '../../services/voice/profiles/profileStore';
import { VersionContentSchema, renderCall, contentHash, normalizeContent } from '../../services/voice/profiles/versionContent';
import { effectiveVoiceTools } from '../../services/voice/profiles/voiceToolPolicy';
import { nextOpenSlotsTool } from '../../services/voice/engines/toolBroker';
import { admissionsKnowledgeTool } from '../../services/voice/profiles/knowledgeTool';
import { createAgent, firstDraftContent, NewAgentSchema } from '../../services/voice/studio/agentCreate';
import { cloneAgent, CloneAgentSchema } from '../../services/voice/studio/agentClone';

export interface ConsoleDeps {
  queries: Pick<typeof Q, 'loadOverviewRows' | 'listAgentCards' | 'listVersions' | 'getProfile'>;
  store: Pick<typeof Store, 'createDraftVersion' | 'changeVersionStatus' | 'ensureProfile' | 'findProfileByKey' | 'versionCount'>;
  enabled: () => boolean;
  config: () => ReturnType<typeof loadVoiceConfig>;
  /** AB3.2: the console knowledge source keys that exist; a draft may only list those (plus admissions_knowledge). */
  knowledgeKeys?: () => Promise<ReadonlySet<string>>;
}

export const productionConsoleDeps = (): ConsoleDeps => ({
  queries: Q, store: Store, config: () => loadVoiceConfig(),
  // eslint-disable-next-line @typescript-eslint/no-var-requires -- lazy: the store pulls the database in
  knowledgeKeys: () => (require('../../services/voice/knowledge/knowledgeStore') as typeof import('../../services/voice/knowledge/knowledgeStore')).knowledgeStore.sourceKeys(),
  enabled: () => { const c = loadVoiceConfig(); return c.valid && c.VOICE_STUDIO_UI_ENABLED; },
});

const OverviewQuery = z.object({ days: z.coerce.number().int().min(1).max(90).default(7), mode: z.enum(['live', 'test']).default('live') }).strict();
const Uuid = z.string().uuid();
const Action = z.enum(['approve', 'publish', 'retire']);
const DraftBody = z.object({ content: z.unknown() }).strict();
const ValidateBody = z.object({ content: z.unknown(), samplePrompt: z.string().max(4_000).optional() }).strict();

/** Tool definitions only matter for the policy preview; their sources are never called here. */
const PREVIEW_TOOLS = [nextOpenSlotsTool(async () => ({ dates: [], timezone: 'America/Chicago' })), admissionsKnowledgeTool(async () => [])];

/** AB3.2: kb_refs naming a console source that does not exist. admissions_knowledge always exists. */
async function unknownSources(raw: unknown, deps: ConsoleDeps): Promise<string[]> {
  const refs = (raw as { kb_refs?: unknown })?.kb_refs;
  if (!Array.isArray(refs) || !deps.knowledgeKeys) return [];
  const own = refs.filter((r): r is string => typeof r === 'string' && r !== 'admissions_knowledge');
  if (own.length === 0) return [];
  const known = await deps.knowledgeKeys();
  return own.filter((r) => !known.has(r));
}

const fail = (res: Response, event: string, e: unknown): void => {
  const errorClass = (e as { errorClass?: string; name?: string })?.errorClass ?? (e as { name?: string })?.name ?? 'StudioError';
  const status = errorClass === 'ValidationError' ? 400 : errorClass === 'NotFound' ? 404 : errorClass === 'LifecycleError' ? 409 : 500;
  if (status === 500) console.warn(JSON.stringify(tapVoiceLog({ level: 'error', service: 'voice-studio', event, outcome: 'failure', error_class: errorClass })));
  res.status(status).json({ error: errorClass, message: status === 500 ? undefined : (e as Error).message });
};

/**
 * Resolved per request, not at import: several existing route tests replace authMiddleware with a
 * partial mock, and a guard captured at import would be undefined there and break module load for
 * every router that composes this one. A missing guard at request time fails CLOSED (500, no handler).
 */
const requireAdmin = (req: Request, res: Response, next: NextFunction): void => Auth.requireAdmin(req, res, next);
const requireFullAdmin = (req: Request, res: Response, next: NextFunction): void => {
  if (typeof Auth.requireFullAdmin !== 'function') { res.status(500).json({ error: 'AuthUnavailable' }); return; }
  Auth.requireFullAdmin(req, res, next);
};

export function buildVoiceStudioConsoleRouter(deps: () => ConsoleDeps = productionConsoleDeps): Router {
  const router = Router();
  const gate = (_req: Request, _res: Response, next: NextFunction) => (deps().enabled() ? next() : next('router'));
  const actor = (req: Request): string => req.admin?.sub ?? '';

  router.get('/api/admin/voice-studio/overview', gate, requireAdmin, async (req, res) => {
    const q = OverviewQuery.safeParse(req.query);
    if (!q.success) { res.status(400).json({ error: 'ValidationError' }); return; }
    try {
      const d = deps();
      const c = d.config();
      const rows = await d.queries.loadOverviewRows(q.data.mode, q.data.days);
      res.json(computeOverview({ mode: q.data.mode, windowDays: q.data.days, ...rows,
        flags: { studioEnabled: c.VOICE_STUDIO_ENABLED, testEnabled: c.VOICE_TEST_ENABLED, gatewayLegacyEnabled: c.VOICE_GATEWAY_LEGACY_ENABLED, engineDefault: c.VOICE_ENGINE_DEFAULT } }));
    } catch (e) { fail(res, 'voice_studio_overview_failed', e); }
  });

  router.get('/api/admin/voice-studio/agents', gate, requireAdmin, async (_req, res) => {
    try { res.json({ agents: await deps().queries.listAgentCards() }); } catch (e) { fail(res, 'voice_studio_agents_failed', e); }
  });

  // AB1.1: create an agent (profile + first draft). Full admins only: it decides what a phone agent says.
  router.post('/api/admin/voice-studio/agents', gate, requireAdmin, requireFullAdmin, async (req, res) => {
    const body = NewAgentSchema.safeParse(req.body ?? {});
    if (!body.success || !actor(req)) { res.status(400).json({ error: 'ValidationError', issues: body.success ? [] : body.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`) }); return; }
    try {
      const r = await createAgent(body.data, actor(req), deps().store, firstDraftContent(body.data));
      res.status(r.status).json(r.body);
    } catch (e) { fail(res, 'voice_studio_agent_create_failed', e); }
  });

  // AB1.4: clone an agent's current version into a NEW agent as its first draft (full admins only, like create).
  router.post('/api/admin/voice-studio/agents/:profileId/clone', gate, requireAdmin, requireFullAdmin, async (req, res) => {
    const id = Uuid.safeParse(req.params.profileId);
    const body = CloneAgentSchema.safeParse(req.body ?? {});
    if (!id.success || !body.success || !actor(req)) { res.status(400).json({ error: 'ValidationError', issues: body.success ? [] : body.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`) }); return; }
    try {
      const d = deps();
      const r = await cloneAgent(id.data, body.data, actor(req), { ...d.store, getProfile: d.queries.getProfile, listVersions: d.queries.listVersions });
      res.status(r.status).json(r.body);
    } catch (e) { fail(res, 'voice_studio_agent_clone_failed', e); }
  });

  router.get('/api/admin/voice-studio/agents/:profileId/versions', gate, requireAdmin, async (req, res) => {
    const id = Uuid.safeParse(req.params.profileId);
    if (!id.success) { res.status(400).json({ error: 'ValidationError' }); return; }
    try {
      const v = await deps().queries.listVersions(id.data);
      if (!v) { res.status(404).json({ error: 'NotFound' }); return; }
      res.json({ versions: v });
    } catch (e) { fail(res, 'voice_studio_versions_failed', e); }
  });

  router.post('/api/admin/voice-studio/agents/:profileId/versions', gate, requireAdmin, async (req, res) => {
    const id = Uuid.safeParse(req.params.profileId);
    const body = DraftBody.safeParse(req.body);
    if (!id.success || !body.success || !actor(req)) { res.status(400).json({ error: 'ValidationError' }); return; }
    try {
      const missing = await unknownSources(body.data.content, deps());
      if (missing.length) { res.status(400).json({ error: 'ValidationError', message: `kb_refs: no knowledge source named ${missing.join(', ')}` }); return; }
      const r = await deps().store.createDraftVersion(id.data, body.data.content, actor(req));
      res.status(r.created ? 201 : 200).json(r);
    } catch (e) { fail(res, 'voice_studio_draft_failed', e); }
  });

  router.post('/api/admin/voice-studio/agents/:profileId/validate', gate, requireAdmin, async (req, res) => {
    const id = Uuid.safeParse(req.params.profileId);
    const body = ValidateBody.safeParse(req.body);
    if (!id.success || !body.success) { res.status(400).json({ error: 'ValidationError' }); return; }
    try {
      const profile = await deps().queries.getProfile(id.data);
      if (!profile) { res.status(404).json({ error: 'NotFound' }); return; }
      const parsed = VersionContentSchema.safeParse(body.data.content);
      if (!parsed.success) { res.json({ valid: false, issues: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`) }); return; }
      const missing = await unknownSources(parsed.data, deps());
      if (missing.length) { res.json({ valid: false, issues: [`kb_refs: no knowledge source named ${missing.join(', ')}`] }); return; }
      const content = normalizeContent(parsed.data);
      const tools = effectiveVoiceTools({ agentKey: profile.agent_key, brandSlug: profile.brand_slug, versionPermissions: content.tool_permissions, registered: PREVIEW_TOOLS });
      const preview = renderCall(content, { prompt: body.data.samplePrompt ?? 'Sample call purpose.' });
      res.json({ valid: true, hash: contentHash(content), preview, tools: { allowed: tools.allowed.map((t) => t.def.name), denied: tools.denied } });
    } catch (e) { fail(res, 'voice_studio_validate_failed', e); }
  });

  router.post('/api/admin/voice-studio/versions/:versionId/:action', gate, requireAdmin, requireFullAdmin, async (req, res) => {
    const id = Uuid.safeParse(req.params.versionId);
    const action = Action.safeParse(req.params.action);
    if (!id.success || !action.success || !actor(req)) { res.status(400).json({ error: 'ValidationError' }); return; }
    try { res.json({ version: await deps().store.changeVersionStatus(id.data, action.data, actor(req)) }); } catch (e) { fail(res, 'voice_studio_lifecycle_failed', e); }
  });

  return router;
}

export default buildVoiceStudioConsoleRouter();
