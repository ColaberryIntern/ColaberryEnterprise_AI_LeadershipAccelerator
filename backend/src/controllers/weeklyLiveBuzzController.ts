import type { Request, Response } from 'express';
import { z } from 'zod';
import { MAX_LIKE_OURS_QUERIES, MAX_STORIES, runBuzzCheck, runStoryProof, type BuzzResult } from '../services/weeklyLive/shorts/buzzCheck';
import type { StoryProof } from '../services/weeklyLive/shorts/buzzRules';

/**
 * The buzz check on Studio setup (Ali's Dec 2 rules, services/weeklyLive/shorts/buzzRules.ts). Full
 * administrators only (in the router). Read-only against YouTube, so a retry is always safe.
 */
const Text = (max: number) => z.string().trim().min(2).max(max);
const BuzzBody = z.object({
  topic: Text(80),
  names: z.array(Text(60)).max(5).default([]),
  likeOursQueries: z.array(Text(80)).min(1).max(MAX_LIKE_OURS_QUERIES),
}).strict();
const StoryBody = z.object({
  stories: z.array(z.object({ label: Text(80), query: Text(80), names: z.array(Text(60)).max(5).default([]) }).strict()).min(1).max(MAX_STORIES),
}).strict();

const Video = z.object({ id: z.string(), url: z.string(), title: z.string(), channel: z.string(), description: z.string(), views: z.number().nullable(), publishedAt: z.string(), ageDays: z.number() }).strict();
const Part = z.object({ pass: z.boolean(), days: z.number(), checked: z.number(), meeting: z.number(), proof: z.array(Video) }).strict();
const BuzzSchema = z.object({ pass: z.boolean(), topic: Part, likeOurs: Part, reason: z.string(), humanCheck: z.string(), topicName: z.string(), checkedAt: z.string(), searches: z.number() }).strict();
const StorySchema = z.object({ label: z.string(), pass: z.boolean(), fresh: z.boolean(), proof: Video.nullable() }).strict();
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
const inStep: [Same<z.infer<typeof BuzzSchema>, BuzzResult>, Same<z.infer<typeof StorySchema>, StoryProof>] = [true, true];
void inStep;

function checked<T>(schema: z.ZodType<T>, value: T, what: string): T {
  const p = schema.safeParse(value);
  if (!p.success) {
    const where = p.error.issues[0].path.join('.');
    if (process.env.NODE_ENV !== 'production') throw Object.assign(new Error(`${what} response does not match its type at ${where}`), { name: 'ContractViolation' });
    console.error(JSON.stringify({ level: 'error', service: 'backend', event: `weekly_live.${what}_response`, outcome: 'failure', error_class: 'ContractViolation', context: { path: where } }));
  }
  return value;
}
const bad = (res: Response, issues: z.ZodIssue[]) => res.status(400).json({ error: 'Invalid request', issues: issues.map((i) => `${i.path.join('.')}: ${i.message}`) });
function fail(res: Response, e: unknown, event: string) {
  console.error(JSON.stringify({ level: 'error', service: 'backend', event: `weekly_live.${event}`, outcome: 'failure', error_class: e instanceof Error ? e.name : 'Unknown' }));
  return res.status(502).json({ error: 'YouTube could not be reached or is over its daily limit. Try again later.' });
}

export async function handleBuzzCheck(req: Request, res: Response) {
  const body = BuzzBody.safeParse(req.body ?? {});
  if (!body.success) return bad(res, body.error.issues);
  try { return res.json(checked(BuzzSchema, await runBuzzCheck(body.data), 'buzz_check')); } catch (e) { return fail(res, e, 'buzz_check'); }
}

export async function handleStoryProof(req: Request, res: Response) {
  const body = StoryBody.safeParse(req.body ?? {});
  if (!body.success) return bad(res, body.error.issues);
  try { return res.json({ stories: (await runStoryProof(body.data.stories)).map((s) => checked(StorySchema, s, 'story_proof')) }); } catch (e) { return fail(res, e, 'story_proof'); }
}
