/**
 * Voice Studio post-call webhooks (AB3.3). None of these routes exist (404) unless VOICE_STUDIO_UI_ENABLED is on.
 *
 *   GET  /api/admin/voice-studio/agents/:profileId/hooks                       hooks (never the secret) + recent deliveries
 *   POST /api/admin/voice-studio/agents/:profileId/hooks                       full admin: { endpointUrl, includeTranscript? }; secret once
 *   POST /api/admin/voice-studio/agents/:profileId/hooks/:id                   full admin: { status }
 *   POST /api/admin/voice-studio/agents/:profileId/deliveries/:id/requeue      full admin: a dead delivery back to pending
 *
 * The host must be on the owner allowlist (VOICE_WEBHOOK_ALLOWED_HOSTS) at creation and on every send.
 */
import { Router, type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import * as Auth from '../../middlewares/authMiddleware';
import { tapVoiceLog } from '../../services/voice/ops/opsMetrics';
import { loadVoiceConfig } from '../../services/voice/voiceConfig';
import { allowedHosts, checkUrl } from '../../services/voice/webhooks/safeEgress';
import type { postCallHookStore as Store } from '../../services/voice/webhooks/postCallHookStore';

export interface HooksRouteDeps { enabled: () => boolean; allowHosts: () => string | undefined; store: () => typeof Store; agentExists: (profileId: string) => Promise<boolean> }

export const productionHooksRouteDeps = (): HooksRouteDeps => ({
  enabled: () => { const c = loadVoiceConfig(); return c.valid && c.VOICE_STUDIO_UI_ENABLED; },
  allowHosts: () => loadVoiceConfig().VOICE_WEBHOOK_ALLOWED_HOSTS,
  /* eslint-disable @typescript-eslint/no-var-requires -- lazy: these pull the database in */
  store: () => (require('../../services/voice/webhooks/postCallHookStore') as typeof import('../../services/voice/webhooks/postCallHookStore')).postCallHookStore,
  agentExists: async (profileId) => {
    const Q = require('../../services/voice/studio/studioQueries') as typeof import('../../services/voice/studio/studioQueries');
    const { LEGACY_TENANT_ID } = require('../../services/voice/gateway/legacyFacade') as typeof import('../../services/voice/gateway/legacyFacade');
    const p = await Q.getProfile(profileId);
    return Boolean(p && p.tenant_id === LEGACY_TENANT_ID);
  },
});

const requireAdmin = (req: Request, res: Response, next: NextFunction): void => Auth.requireAdmin(req, res, next);
const requireFullAdmin = (req: Request, res: Response, next: NextFunction): void => {
  if (typeof Auth.requireFullAdmin !== 'function') { res.status(500).json({ error: 'AuthUnavailable' }); return; }
  Auth.requireFullAdmin(req, res, next);
};
const Uuid = z.string().uuid();
const NewHook = z.object({ endpointUrl: z.string().url().max(500).startsWith('https://'), includeTranscript: z.boolean().default(false) }).strict();
const StatusBody = z.object({ status: z.enum(['active', 'disabled']) }).strict();

export function buildVoiceStudioHooksRouter(deps: () => HooksRouteDeps = productionHooksRouteDeps): Router {
  const router = Router();
  const gate = (_req: Request, _res: Response, next: NextFunction) => (deps().enabled() ? next() : next('router'));
  const actor = (req: Request): string => req.admin?.sub ?? '';
  const run = async (res: Response, event: string, fn: () => Promise<void>) => {
    try { await fn(); } catch (e) {
      const errorClass = (e as { name?: string })?.name || 'HooksError';
      console.warn(JSON.stringify(tapVoiceLog({ level: 'error', service: 'voice-studio', event, outcome: 'failure', error_class: errorClass })));
      res.status(500).json({ error: errorClass });
    }
  };
  const P = '/api/admin/voice-studio/agents/:profileId';

  router.get(`${P}/hooks`, gate, requireAdmin, (req, res) => run(res, 'voice_hooks_list_failed', async () => {
    const id = Uuid.safeParse(req.params.profileId);
    if (!id.success) { res.status(400).json({ error: 'ValidationError' }); return; }
    if (!(await deps().agentExists(id.data))) { res.status(404).json({ error: 'NotFound' }); return; }
    const [hooks, deliveries] = await Promise.all([deps().store().list(id.data), deps().store().deliveries(id.data)]);
    res.json({ hooks, deliveries, allowlistSet: Boolean(deps().allowHosts()) });
  }));

  router.post(`${P}/hooks`, gate, requireAdmin, requireFullAdmin, (req, res) => run(res, 'voice_hook_create_failed', async () => {
    const id = Uuid.safeParse(req.params.profileId);
    const b = NewHook.safeParse(req.body ?? {});
    if (!id.success || !b.success || !actor(req)) { res.status(400).json({ error: 'ValidationError', issues: b.success ? [] : b.error.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`) }); return; }
    if (!(await deps().agentExists(id.data))) { res.status(404).json({ error: 'NotFound' }); return; }
    try { checkUrl(b.data.endpointUrl, allowedHosts(deps().allowHosts())); } catch (e) { res.status(400).json({ error: 'EndpointNotAllowed', message: (e as Error).message }); return; }
    const r = await deps().store().create(id.data, b.data, actor(req));
    if (!r.created) { res.status(409).json({ error: 'HookExists' }); return; }
    res.set('Cache-Control', 'no-store');
    res.status(201).json({ id: r.id, signingSecret: r.signingSecret, note: 'Shown once. Each delivery is signed (X-Colaberry-Signature) and carries delivery_id; drop a delivery_id you have already processed.' });
  }));

  router.post(`${P}/hooks/:id`, gate, requireAdmin, requireFullAdmin, (req, res) => run(res, 'voice_hook_status_failed', async () => {
    const pid = Uuid.safeParse(req.params.profileId);
    const hid = Uuid.safeParse(req.params.id);
    const b = StatusBody.safeParse(req.body ?? {});
    if (!pid.success || !hid.success || !b.success || !actor(req)) { res.status(400).json({ error: 'ValidationError' }); return; }
    const ok = await deps().store().setStatus(pid.data, hid.data, b.data.status, actor(req));
    res.status(ok ? 200 : 404).json(ok ? { status: b.data.status } : { error: 'NotFound' });
  }));

  router.post(`${P}/deliveries/:id/requeue`, gate, requireAdmin, requireFullAdmin, (req, res) => run(res, 'voice_hook_requeue_failed', async () => {
    const pid = Uuid.safeParse(req.params.profileId);
    const did = Uuid.safeParse(req.params.id);
    if (!pid.success || !did.success || !actor(req)) { res.status(400).json({ error: 'ValidationError' }); return; }
    const ok = await deps().store().requeue(pid.data, did.data, actor(req));
    res.status(ok ? 200 : 404).json(ok ? { requeued: true } : { error: 'NotFound', message: 'No dead delivery with that id for this agent.' });
  }));

  return router;
}
