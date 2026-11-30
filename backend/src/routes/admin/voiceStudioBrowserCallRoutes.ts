/**
 * AB3.4: console browser test calls. Full admins only (same as a phone test), and the routes exist only while
 * test calls are on (VOICE_TEST_ENABLED) AND the TwiML App is configured (VOICE_BROWSER_CALL_APP_SID).
 *   POST /api/admin/voice-studio/browser-tests            start: the same limits as a phone test; returns a
 *                                                         5-minute token and a single-use reference (no-store)
 *   POST /api/admin/voice-studio/browser-tests/:id/cancel the browser never connected: close the row
 * The call's progress is read with the existing GET /api/admin/voice-studio/tests/:callId.
 */
import { Router, type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import { requireAdmin, requireFullAdmin } from '../../middlewares/authMiddleware';
import { tapVoiceLog } from '../../services/voice/ops/opsMetrics';
import { loadVoiceConfig } from '../../services/voice/voiceConfig';
import { cancelBrowserTest, startBrowserTest, type BrowserCallDeps } from '../../services/voice/testlab/browserCallService';

const P = '/api/admin/voice-studio/browser-tests';

const productionDeps = (): BrowserCallDeps => (require('../../services/voice/testlab/browserCallStore') as typeof import('../../services/voice/testlab/browserCallStore')).productionBrowserCallDeps();
const defaultEnabled = (): boolean => { const c = loadVoiceConfig(); return c.valid && c.VOICE_TEST_ENABLED && !!c.VOICE_BROWSER_CALL_APP_SID; };

export function buildVoiceStudioBrowserCallRouter(deps: () => BrowserCallDeps = productionDeps, enabled: () => boolean = defaultEnabled): Router {
  const router = Router();
  const gate = (_req: Request, _res: Response, next: NextFunction) => (enabled() ? next() : next('router'));
  const fail = (res: Response, event: string, e: unknown) => {
    console.warn(JSON.stringify(tapVoiceLog({ level: 'error', service: 'voice-studio', event, outcome: 'failure', error_class: (e as { name?: string })?.name || 'TestLabError' })));
    res.status(500).json({ error: 'TestLabError' });
  };

  router.post(P, gate, requireAdmin, requireFullAdmin, async (req: Request, res: Response) => {
    try {
      const r = await startBrowserTest(req.body, req.admin?.sub ?? 'admin', deps());
      res.set('Cache-Control', 'no-store').status(r.status).json(r.body);
    } catch (e) { fail(res, 'voice_browser_test_start_failed', e); }
  });

  router.post(`${P}/:callId/cancel`, gate, requireAdmin, requireFullAdmin, async (req: Request, res: Response) => {
    const id = z.string().uuid().safeParse(req.params.callId);
    if (!id.success) { res.status(400).json({ error: 'ValidationError' }); return; }
    try {
      const r = await cancelBrowserTest(id.data, req.admin?.sub ?? 'admin', deps());
      res.status(r.status).json(r.body);
    } catch (e) { fail(res, 'voice_browser_test_cancel_failed', e); }
  });
  return router;
}
