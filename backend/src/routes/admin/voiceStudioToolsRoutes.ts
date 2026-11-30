/**
 * Voice Studio custom tools (AB3.1). None of these routes exist (404) unless VOICE_STUDIO_UI_ENABLED is on.
 *
 *   GET  /api/admin/voice-studio/agents/:profileId/tools          the agent's custom tools (never the secret)
 *   POST /api/admin/voice-studio/agents/:profileId/tools          full admin: define one; the signing secret is returned ONCE
 *   POST /api/admin/voice-studio/agents/:profileId/tools/:id      full admin: { status: active | disabled }
 *
 * The endpoint host must be on the owner allowlist (VOICE_WEBHOOK_ALLOWED_HOSTS) at creation, and is checked
 * again on every send. Custom tools are for agents made in the console; a coded agent (Cory) keeps its
 * registry tools only, so defining one there is refused rather than silently unusable.
 */
import { Router, type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import * as Auth from '../../middlewares/authMiddleware';
import { tapVoiceLog } from '../../services/voice/ops/opsMetrics';
import { loadVoiceConfig } from '../../services/voice/voiceConfig';
import { CustomToolInput } from '../../services/voice/customTools/customToolDef';
import { allowedHosts, checkUrl } from '../../services/voice/webhooks/safeEgress';
import type { customToolStore as Store } from '../../services/voice/customTools/customToolStore';

export interface ToolsRouteDeps {
  enabled: () => boolean;
  allowHosts: () => string | undefined;
  store: () => typeof Store;
  /** The agent: exists in the agent tenant? coded (registry) agent? */
  agent: (profileId: string) => Promise<{ agentKey: string; coded: boolean } | null>;
}

export const productionToolsRouteDeps = (): ToolsRouteDeps => ({
  enabled: () => { const c = loadVoiceConfig(); return c.valid && c.VOICE_STUDIO_UI_ENABLED; },
  allowHosts: () => loadVoiceConfig().VOICE_WEBHOOK_ALLOWED_HOSTS,
  /* eslint-disable @typescript-eslint/no-var-requires -- lazy: these pull the database in */
  store: () => (require('../../services/voice/customTools/customToolStore') as typeof import('../../services/voice/customTools/customToolStore')).customToolStore,
  agent: async (profileId) => {
    const Q = require('../../services/voice/studio/studioQueries') as typeof import('../../services/voice/studio/studioQueries');
    const { LEGACY_TENANT_ID } = require('../../services/voice/gateway/legacyFacade') as typeof import('../../services/voice/gateway/legacyFacade');
    const { isCodedAgent } = require('../../services/agents/tools/agentToolRegistry') as typeof import('../../services/agents/tools/agentToolRegistry');
    const p = await Q.getProfile(profileId);
    return p && p.tenant_id === LEGACY_TENANT_ID ? { agentKey: p.agent_key, coded: isCodedAgent(p.agent_key) } : null;
  },
});

const requireAdmin = (req: Request, res: Response, next: NextFunction): void => Auth.requireAdmin(req, res, next);
const requireFullAdmin = (req: Request, res: Response, next: NextFunction): void => {
  if (typeof Auth.requireFullAdmin !== 'function') { res.status(500).json({ error: 'AuthUnavailable' }); return; }
  Auth.requireFullAdmin(req, res, next);
};
const Uuid = z.string().uuid();
const StatusBody = z.object({ status: z.enum(['active', 'disabled']) }).strict();

export function buildVoiceStudioToolsRouter(deps: () => ToolsRouteDeps = productionToolsRouteDeps): Router {
  const router = Router();
  const gate = (_req: Request, _res: Response, next: NextFunction) => (deps().enabled() ? next() : next('router'));
  const actor = (req: Request): string => req.admin?.sub ?? '';
  const run = async (res: Response, event: string, fn: () => Promise<void>) => {
    try { await fn(); } catch (e) {
      const errorClass = (e as { name?: string })?.name || 'ToolsError';
      console.warn(JSON.stringify(tapVoiceLog({ level: 'error', service: 'voice-studio', event, outcome: 'failure', error_class: errorClass })));
      res.status(500).json({ error: errorClass });
    }
  };
  const P = '/api/admin/voice-studio/agents/:profileId/tools';

  router.get(P, gate, requireAdmin, (req, res) => run(res, 'voice_tools_list_failed', async () => {
    const id = Uuid.safeParse(req.params.profileId);
    if (!id.success) { res.status(400).json({ error: 'ValidationError' }); return; }
    if (!(await deps().agent(id.data))) { res.status(404).json({ error: 'NotFound' }); return; }
    res.json({ tools: await deps().store().list(id.data), allowlistSet: Boolean(deps().allowHosts()) });
  }));

  router.post(P, gate, requireAdmin, requireFullAdmin, (req, res) => run(res, 'voice_tool_create_failed', async () => {
    const id = Uuid.safeParse(req.params.profileId);
    const b = CustomToolInput.safeParse(req.body ?? {});
    if (!id.success || !b.success || !actor(req)) { res.status(400).json({ error: 'ValidationError', issues: b.success ? [] : b.error.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`) }); return; }
    const agent = await deps().agent(id.data);
    if (!agent) { res.status(404).json({ error: 'NotFound' }); return; }
    if (agent.coded) { res.status(409).json({ error: 'CodedAgent', message: 'This agent uses the tools set in code; custom tools are for agents made in the console.' }); return; }
    try { checkUrl(b.data.endpointUrl, allowedHosts(deps().allowHosts())); } catch (e) {
      res.status(400).json({ error: 'EndpointNotAllowed', message: (e as Error).message }); return;
    }
    const r = await deps().store().create(id.data, b.data, actor(req));
    if (!r.created) { res.status(409).json({ error: 'ToolNameTaken' }); return; }
    res.set('Cache-Control', 'no-store');
    res.status(201).json({ id: r.id, signingSecret: r.signingSecret, note: 'Shown once. The endpoint verifies X-Colaberry-Signature (HMAC-SHA256 of "<timestamp>.<body>").' });
  }));

  router.post(`${P}/:id`, gate, requireAdmin, requireFullAdmin, (req, res) => run(res, 'voice_tool_status_failed', async () => {
    const pid = Uuid.safeParse(req.params.profileId);
    const tid = Uuid.safeParse(req.params.id);
    const b = StatusBody.safeParse(req.body ?? {});
    if (!pid.success || !tid.success || !b.success || !actor(req)) { res.status(400).json({ error: 'ValidationError' }); return; }
    const ok = await deps().store().setStatus(pid.data, tid.data, b.data.status, actor(req));
    res.status(ok ? 200 : 404).json(ok ? { status: b.data.status } : { error: 'NotFound' });
  }));

  return router;
}
