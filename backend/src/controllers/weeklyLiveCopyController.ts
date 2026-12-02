import type { Request, Response } from 'express';
import { z } from 'zod';
import { checkPostCopy, PLATFORMS, type CopyCheckResult } from '../services/weeklyLive/postCopy';

/**
 * Post copy check on Studio setup (Basecamp WL9.1). Full administrators only (in the router). Pure and
 * read-only: nothing is stored, so a retry is always safe. Field caps sit well above every platform
 * limit, so an over-limit title still reaches the check and gets a plain "too long" answer instead of
 * a 400; anything past the caps is not real post copy and is refused.
 */
const Body = z.object({
  platform: z.enum(PLATFORMS),
  title: z.string().max(1000).optional(),
  description: z.string().max(20000).optional(),
  tags: z.array(z.string().max(200)).max(100).optional(),
}).strict();

const Problem = z.object({
  field: z.enum(['title', 'description', 'tags']),
  rule: z.string(),
  match: z.string(),
  message: z.string(),
}).strict();
const ResultSchema = z.object({ ok: z.boolean(), platform: z.enum(PLATFORMS), problems: z.array(Problem) }).strict();

function checked(value: CopyCheckResult): CopyCheckResult {
  const p = ResultSchema.safeParse(value);
  if (!p.success) {
    const where = p.error.issues[0].path.join('.');
    if (process.env.NODE_ENV !== 'production') throw Object.assign(new Error(`copy_check response does not match its type at ${where}`), { name: 'ContractViolation' });
    console.error(JSON.stringify({ level: 'error', service: 'backend', event: 'weekly_live.copy_check_response', outcome: 'failure', error_class: 'ContractViolation', context: { path: where } }));
  }
  return value;
}

export function handleCopyCheck(req: Request, res: Response) {
  const body = Body.safeParse(req.body ?? {});
  if (!body.success) return res.status(400).json({ error: 'Invalid request', issues: body.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`) });
  try {
    const result = checked(checkPostCopy(body.data));
    console.log(JSON.stringify({ level: 'info', service: 'backend', event: 'weekly_live.copy_check', outcome: 'success', context: { platform: result.platform, problems: result.problems.length } }));
    return res.json(result);
  } catch (e) {
    console.error(JSON.stringify({ level: 'error', service: 'backend', event: 'weekly_live.copy_check', outcome: 'failure', error_class: e instanceof Error ? e.name : 'Unknown' }));
    return res.status(500).json({ error: 'The copy check could not run. Try again.' });
  }
}
