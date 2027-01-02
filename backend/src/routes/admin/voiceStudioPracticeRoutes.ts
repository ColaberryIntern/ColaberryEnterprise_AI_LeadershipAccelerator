/**
 * Voice Studio practice chat: talk to an agent's published version in text (services/voice/practice/). The
 * routes exist only while the console is on (VOICE_STUDIO_UI_ENABLED). Full admins only, because every turn is a
 * paid model call; at most RATE_LIMIT requests per admin per RATE_WINDOW_MS (in memory, per server process).
 *   POST /api/admin/voice-studio/agents/:id/practice         { lines }  the agent's answer to the last caller line
 *                                                                       (no lines: the greeting the call opens with)
 *   POST /api/admin/voice-studio/agents/:id/practice/finish  { lines }  the post-call email it WOULD send; never sent
 * Nothing is stored. Logs carry the event, agent id and error class; never the conversation.
 */
import { Router, type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import * as Auth from '../../middlewares/authMiddleware';
import { tapVoiceLog } from '../../services/voice/ops/opsMetrics';
import { loadVoiceConfig } from '../../services/voice/voiceConfig';
import { MAX_CALLER_TURNS, MAX_LINE_CHARS } from '../../services/voice/practice/practiceChat';
import type { PracticeDeps } from '../../services/voice/practice/practiceService';

export const RATE_LIMIT = 60;
export const RATE_WINDOW_MS = 10 * 60 * 1000;

const Lines = z.object({
  lines: z.array(z.object({ role: z.enum(['caller', 'agent']), text: z.string().trim().min(1).max(MAX_LINE_CHARS) }).strict()).max(MAX_CALLER_TURNS * 2),
}).strict().refine((b) => b.lines.filter((l) => l.role === 'caller').length <= MAX_CALLER_TURNS, `at most ${MAX_CALLER_TURNS} caller lines`);

type Service = typeof import('../../services/voice/practice/practiceService');
// eslint-disable-next-line @typescript-eslint/no-var-requires -- lazy: the service pulls the database, tools and model clients in
const service = (): Service => require('../../services/voice/practice/practiceService') as Service;
const defaultEnabled = (): boolean => { const c = loadVoiceConfig(); return c.valid && c.VOICE_STUDIO_UI_ENABLED; };

const requireAdmin = (req: Request, res: Response, next: NextFunction): void => Auth.requireAdmin(req, res, next);
const requireFullAdmin = (req: Request, res: Response, next: NextFunction): void => {
  if (typeof Auth.requireFullAdmin !== 'function') { res.status(500).json({ error: 'AuthUnavailable' }); return; }
  Auth.requireFullAdmin(req, res, next);
};

export function buildVoiceStudioPracticeRouter(deps: () => PracticeDeps = () => service().productionPracticeDeps(), enabled: () => boolean = defaultEnabled,
  now: () => number = Date.now): Router {
  const router = Router();
  const hits = new Map<string, number[]>();
  const gate = (_req: Request, _res: Response, next: NextFunction) => (enabled() ? next() : next('router'));
  const limited = (who: string): boolean => {
    const t = now();
    const recent = (hits.get(who) ?? []).filter((x) => t - x < RATE_WINDOW_MS);
    if (recent.length >= RATE_LIMIT) { hits.set(who, recent); return true; }
    hits.set(who, [...recent, t]);
    return false;
  };
  const log = (event: string, outcome: string, extra: Record<string, unknown>) => console.log(JSON.stringify(tapVoiceLog({ level: outcome === 'failure' ? 'error' : 'info', service: 'voice-studio', event, outcome, ...extra })));

  const handle = (kind: 'turn' | 'finish') => async (req: Request, res: Response) => {
    const id = z.string().uuid().safeParse(req.params.id);
    const b = Lines.safeParse(req.body ?? {});
    if (!id.success || !b.success) { res.status(400).json({ error: 'ValidationError', issues: b.success ? [] : b.error.issues.map((i) => i.message) }); return; }
    if (kind === 'turn' && b.data.lines.length > 0 && b.data.lines[b.data.lines.length - 1].role !== 'caller') { res.status(400).json({ error: 'ValidationError', issues: ['the last line must be the caller\'s'] }); return; }
    if (limited(req.admin?.sub ?? 'admin')) { res.status(429).json({ error: 'RateLimited', message: 'Too many practice turns in ten minutes. Wait a few minutes.' }); return; }
    const started = now();
    try {
      const fn = kind === 'turn' ? service().practice : service().finishPractice;
      const r = await fn(id.data, b.data.lines, deps());
      const errorClass = (r.body as { errorClass?: string; error?: string }).errorClass ?? (r.status === 200 ? undefined : (r.body as { error?: string }).error);
      log(`voice_practice_${kind}`, r.status === 200 && !errorClass ? 'success' : 'partial', { agent_profile_id: id.data, duration_ms: now() - started, status: r.status, ...(errorClass ? { error_class: errorClass } : {}) });
      res.set('Cache-Control', 'no-store').status(r.status).json(r.body);
    } catch (e) {
      const errorClass = (e as { name?: string })?.name || 'PracticeError';
      log(`voice_practice_${kind}`, 'failure', { agent_profile_id: id.data, duration_ms: now() - started, error_class: errorClass });
      res.status(500).json({ error: errorClass, message: 'The practice chat failed. Try again.' });
    }
  };

  const P = '/api/admin/voice-studio/agents/:id/practice';
  router.post(P, gate, requireAdmin, requireFullAdmin, handle('turn'));
  router.post(`${P}/finish`, gate, requireAdmin, requireFullAdmin, handle('finish'));
  return router;
}
