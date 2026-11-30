/**
 * Voice Studio numbers admin (AB2.2). None of these routes exist (404) unless VOICE_STUDIO_UI_ENABLED is on.
 * All three are full-admin only: they decide which agent answers a phone line.
 *
 *   POST /api/admin/voice-studio/numbers/register      { sid, ref }                 a number we already own -> Test Lab line
 *   POST /api/admin/voice-studio/numbers/:id/assign    { profileId | null }         the agent an inbound call speaks
 *   POST /api/admin/voice-studio/numbers/:id/inbound   { on, hours?, fallback?, confirm? }   inbound answering on/off
 *
 * Rules live in services/voice/numbers/numberAdmin.ts; storage (with an audit row per change) in numberStore.ts.
 * Nothing here changes a webhook at Twilio, buys, ports or releases a number, or returns a full phone number.
 */
import { Router, type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import * as Auth from '../../middlewares/authMiddleware';
import { tapVoiceLog } from '../../services/voice/ops/opsMetrics';
import { loadVoiceConfig } from '../../services/voice/voiceConfig';
import { AssignSchema, InboundSchema, RegisterSchema, assignNumber, registerNumber, setNumberInbound, type AdminResult, type NumberAdminDeps } from '../../services/voice/numbers/numberAdmin';

export interface NumbersRouteDeps { enabled: () => boolean; admin: () => NumberAdminDeps }

export const productionNumbersRouteDeps = (): NumbersRouteDeps => ({
  enabled: () => { const c = loadVoiceConfig(); return c.valid && c.VOICE_STUDIO_UI_ENABLED; },
  // eslint-disable-next-line @typescript-eslint/no-var-requires -- lazy: the store pulls the database in
  admin: () => (require('../../services/voice/numbers/numberStore') as typeof import('../../services/voice/numbers/numberStore')).productionNumberDeps(),
});

/** Resolved per request (see voiceStudioConsoleRoutes.ts): a missing guard fails CLOSED. */
const requireAdmin = (req: Request, res: Response, next: NextFunction): void => Auth.requireAdmin(req, res, next);
const requireFullAdmin = (req: Request, res: Response, next: NextFunction): void => {
  if (typeof Auth.requireFullAdmin !== 'function') { res.status(500).json({ error: 'AuthUnavailable' }); return; }
  Auth.requireFullAdmin(req, res, next);
};

const Uuid = z.string().uuid();
const issues = (e: z.ZodError) => e.issues.map((i) => `${i.path.join('.')}: ${i.message}`);

export function buildVoiceStudioNumbersRouter(deps: () => NumbersRouteDeps = productionNumbersRouteDeps): Router {
  const router = Router();
  const gate = (_req: Request, _res: Response, next: NextFunction) => (deps().enabled() ? next() : next('router'));
  const actor = (req: Request): string => req.admin?.sub ?? '';
  const run = async (res: Response, event: string, fn: () => Promise<AdminResult>) => {
    try { const r = await fn(); res.status(r.status).json(r.body); } catch (e) {
      const errorClass = (e as { name?: string })?.name || 'NumberAdminError';
      console.warn(JSON.stringify(tapVoiceLog({ level: 'error', service: 'voice-studio', event, outcome: 'failure', error_class: errorClass })));
      res.status(500).json({ error: errorClass });
    }
  };

  router.post('/api/admin/voice-studio/numbers/register', gate, requireAdmin, requireFullAdmin, async (req, res) => {
    const b = RegisterSchema.safeParse(req.body ?? {});
    if (!b.success || !actor(req)) { res.status(400).json({ error: 'ValidationError', issues: b.success ? [] : issues(b.error) }); return; }
    await run(res, 'voice_number_register_failed', () => registerNumber(b.data, actor(req), deps().admin()));
  });

  router.post('/api/admin/voice-studio/numbers/:id/assign', gate, requireAdmin, requireFullAdmin, async (req, res) => {
    const id = Uuid.safeParse(req.params.id);
    const b = AssignSchema.safeParse(req.body ?? {});
    if (!id.success || !b.success || !actor(req)) { res.status(400).json({ error: 'ValidationError', issues: b.success ? [] : issues(b.error) }); return; }
    await run(res, 'voice_number_assign_failed', () => assignNumber(id.data, b.data.profileId, actor(req), deps().admin()));
  });

  router.post('/api/admin/voice-studio/numbers/:id/inbound', gate, requireAdmin, requireFullAdmin, async (req, res) => {
    const id = Uuid.safeParse(req.params.id);
    const b = InboundSchema.safeParse(req.body ?? {});
    if (!id.success || !b.success || !actor(req)) { res.status(400).json({ error: 'ValidationError', issues: b.success ? [] : issues(b.error) }); return; }
    await run(res, 'voice_number_inbound_failed', () => setNumberInbound(id.data, b.data, actor(req), deps().admin()));
  });

  return router;
}
