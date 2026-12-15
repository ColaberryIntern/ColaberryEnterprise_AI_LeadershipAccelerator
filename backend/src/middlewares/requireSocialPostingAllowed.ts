import type { NextFunction, Request, Response } from 'express';
import { checkSocialPosting } from '../services/socialPostingGuard';

export const SOCIAL_POSTING_STOPPED_MESSAGE = 'Automated social posting is stopped by the global kill switch.';

/**
 * Route guard for admin actions that send, or approve an automatic send of,
 * AI-written social content (stop-guard plan R3, D8, recommended rule 5).
 * While the switch is on, or cannot be read, it answers 409 BEFORE the handler
 * runs, so nothing is read, approved, queued or posted. A person's own posts
 * (the mark-posted routes) do not use this guard and keep working.
 */
export async function requireSocialPostingAllowed(req: Request, res: Response, next: NextFunction): Promise<void> {
  const gate = await checkSocialPosting('openclaw', `route:${req.method} ${req.route?.path ?? req.path}`);
  if (!gate.allowed) {
    res.status(409).json({ error: SOCIAL_POSTING_STOPPED_MESSAGE, blocked: true, reason: gate.cause });
    return;
  }
  next();
}
