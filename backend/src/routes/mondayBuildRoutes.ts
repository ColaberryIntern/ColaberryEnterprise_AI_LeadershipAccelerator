import crypto from 'crypto';
import { Router, type Request, type Response } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { defaultMondayDeps, mondaySignupSchema, signUpForMonday, type MondayDeps } from '../services/mondayBuild/mondayBuildSignup';

/**
 * The Monday build session's public pair (BE7.2), for the page at /monday-build.
 *
 *   GET  /api/v1/monday-build/session  -> { session: MondayBuild | null }
 *   POST /api/v1/monday-build/signup   -> { ok, created, session, access }   201 new account, 200 existing one
 *
 * PUBLIC: the caller is a stranger's browser, so it is mounted above adminRoutes (its unscoped guard would answer 401) and
 * the sign-up has the Open House door's own limit, 5 in 15 minutes per address. 400 names the bad fields; 500 leaks nothing.
 */
const Session = z.object({
  event_id: z.string(), title: z.string(), starts_at: z.string(), date_label: z.string(), time_label: z.string(), registration_url: z.string().nullable(),
}).nullable();

const limiter = (windowMs: number, max: number) => rateLimit({ windowMs, max, standardHeaders: true, legacyHeaders: false, message: { error: 'Too many requests. Please try again later.' } });

function log(level: 'info' | 'error', event: string, correlationId: string, context: Record<string, unknown>, errorClass?: string): void {
  const line = JSON.stringify({
    timestamp: new Date().toISOString(), level, service: 'monday_build', event, correlation_id: correlationId,
    outcome: level === 'error' ? 'failure' : 'success', ...(errorClass ? { error_class: errorClass } : {}), context,
  });
  if (level === 'error') console.error(line); else console.log(line);
}

export function mondayBuildRoutes(deps: MondayDeps = defaultMondayDeps): Router {
  const router = Router();

  router.get('/api/v1/monday-build/session', limiter(60_000, 120), async (_req: Request, res: Response) => {
    try {
      res.json({ session: Session.parse(await deps.session()) });
    } catch (err) {
      log('error', 'monday_session_failed', crypto.randomUUID(), { message: String((err as Error)?.message ?? err).slice(0, 200) }, (err as Error)?.name ?? 'Error');
      res.json({ session: null }); // the page then shows no date, never a wrong one
    }
  });

  router.post('/api/v1/monday-build/signup', limiter(15 * 60_000, 5), async (req: Request, res: Response) => {
    const correlationId = crypto.randomUUID();
    const started = Date.now();
    const body = mondaySignupSchema.safeParse(req.body ?? {});
    if (!body.success) {
      res.status(400).json({ error: 'Validation failed', details: body.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })) });
      return;
    }
    try {
      const out = await signUpForMonday(body.data, { ip: req.ip ?? null, userAgent: req.get('user-agent') ?? null, correlationId }, deps);
      log('info', 'monday_signup', correlationId, { created: out.created, has_session: out.session !== null, duration_ms: Date.now() - started });
      res.status(out.created ? 201 : 200).json({ ok: true, created: out.created, session: out.session, access: out.access });
    } catch (err) {
      log('error', 'monday_signup_failed', correlationId, { message: String((err as Error)?.message ?? err).slice(0, 200), duration_ms: Date.now() - started }, (err as Error)?.name ?? 'Error');
      res.status(500).json({ error: 'Could not sign you up just now. Please try again.' });
    }
  });

  return router;
}
