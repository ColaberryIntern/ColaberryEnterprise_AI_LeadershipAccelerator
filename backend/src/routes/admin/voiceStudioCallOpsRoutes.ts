/**
 * Voice Studio call operations (AB2.3). None of these routes exist (404) unless VOICE_STUDIO_UI_ENABLED is on.
 *
 *   GET  /api/admin/voice-studio/live-calls              in-progress calls on our engines (no numbers)
 *   GET  /api/admin/voice-studio/calls/:id/transcript    full admin; every view audited first; redacted
 *   POST /api/admin/voice-studio/calls/:id/hangup        full admin; our engines only; audited
 *
 * Rules in services/voice/studio/callOps.ts. A scoped staff role (also role 'admin') can see the live list,
 * like every other console read, but cannot read a transcript or end a call.
 */
import { Router, type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import * as Auth from '../../middlewares/authMiddleware';
import { tapVoiceLog } from '../../services/voice/ops/opsMetrics';
import { loadVoiceConfig } from '../../services/voice/voiceConfig';
import { hangUpCall, productionCallOpsDeps, readTranscript, type CallOpsDeps, type OpsResult } from '../../services/voice/studio/callOps';

export interface CallOpsRouteDeps { enabled: () => boolean; ops: () => CallOpsDeps }
export const productionCallOpsRouteDeps = (): CallOpsRouteDeps => ({
  enabled: () => { const c = loadVoiceConfig(); return c.valid && c.VOICE_STUDIO_UI_ENABLED; },
  ops: productionCallOpsDeps,
});

/** Resolved per request (see voiceStudioConsoleRoutes.ts): a missing guard fails CLOSED. */
const requireAdmin = (req: Request, res: Response, next: NextFunction): void => Auth.requireAdmin(req, res, next);
const requireFullAdmin = (req: Request, res: Response, next: NextFunction): void => {
  if (typeof Auth.requireFullAdmin !== 'function') { res.status(500).json({ error: 'AuthUnavailable' }); return; }
  Auth.requireFullAdmin(req, res, next);
};
const Uuid = z.string().uuid();

export function buildVoiceStudioCallOpsRouter(deps: () => CallOpsRouteDeps = productionCallOpsRouteDeps): Router {
  const router = Router();
  const gate = (_req: Request, _res: Response, next: NextFunction) => (deps().enabled() ? next() : next('router'));
  const actor = (req: Request): string => req.admin?.sub ?? '';
  const run = async (res: Response, event: string, fn: () => Promise<OpsResult>) => {
    try { const r = await fn(); res.status(r.status).json(r.body); } catch (e) {
      const errorClass = (e as { name?: string })?.name || 'CallOpsError';
      console.warn(JSON.stringify(tapVoiceLog({ level: 'error', service: 'voice-studio', event, outcome: 'failure', error_class: errorClass })));
      res.status(500).json({ error: errorClass });
    }
  };

  router.get('/api/admin/voice-studio/live-calls', gate, requireAdmin, async (_req, res) => {
    await run(res, 'voice_live_calls_failed', async () => ({ status: 200, body: { calls: await deps().ops().liveCalls() } }));
  });

  router.get('/api/admin/voice-studio/calls/:id/transcript', gate, requireAdmin, requireFullAdmin, async (req, res) => {
    const id = Uuid.safeParse(req.params.id);
    if (!id.success || !actor(req)) { res.status(400).json({ error: 'ValidationError' }); return; }
    res.set('Cache-Control', 'no-store');
    await run(res, 'voice_transcript_view_failed', () => readTranscript(id.data, actor(req), deps().ops()));
  });

  router.post('/api/admin/voice-studio/calls/:id/hangup', gate, requireAdmin, requireFullAdmin, async (req, res) => {
    const id = Uuid.safeParse(req.params.id);
    if (!id.success || !actor(req)) { res.status(400).json({ error: 'ValidationError' }); return; }
    await run(res, 'voice_call_hangup_route_failed', () => hangUpCall(id.data, actor(req), deps().ops()));
  });

  return router;
}
