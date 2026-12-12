import type { Request, Response } from 'express';
import { z } from 'zod';
import { configuredChannelId, isChannelId, runChannelResults, type ChannelResults, type RoleLookup } from '../services/weeklyLive/shorts/channelResults';
import { storedRoleLookup } from '../services/weeklyLive/content/piecePosting';

/**
 * What our own Shorts did, read from the channel (services/weeklyLive/shorts/channelResults.ts). Full
 * administrators only (in the router). Read-only against YouTube, so a retry is always safe and
 * nothing here writes anywhere.
 *
 * Quota: about 8 units of the key's 10,000 a day, so this is cheap to call on every plan build.
 */

const Query = z.object({
  channelId: z.string().trim().refine(isChannelId, 'must be a YouTube channel id, 24 characters beginning UC').optional(),
  withinDays: z.coerce.number().int().min(1).max(730).optional(),
  maxPages: z.coerce.number().int().min(1).max(12).optional(),
}).strict();

const ShortSchema = z.object({
  id: z.string(), url: z.string(), title: z.string(), views: z.number().nullable(), ageDays: z.number(), seconds: z.number(),
  role: z.enum(['viral_parody', 'new_test_parody', 'ai_news', 'class_topic', 'unrecorded']),
}).strict();
const RowSchema = z.object({
  role: ShortSchema.shape.role, count: z.number(), median: z.number().nullable(),
  best: ShortSchema.nullable(), worst: ShortSchema.nullable(),
}).strict();
const ResultsSchema = z.object({
  channelId: z.string(), readAt: z.string(), shorts: z.array(ShortSchema), channelMedian: z.number().nullable(),
  rows: z.array(RowSchema), unrecorded: z.number(), lines: z.array(z.string()),
}).strict();
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
const inStep: Same<z.infer<typeof ResultsSchema>, ChannelResults> = true;
void inStep;

/**
 * The declared response shape, enforced. Loud outside production (a 500 naming the field) and logged
 * but served in production, per the contract rules. It answers rather than throwing: this handler is
 * async and Express 4 does not catch an async rejection, so a throw here would hang the request.
 */
function contractBreach(value: ChannelResults): string | null {
  const p = ResultsSchema.safeParse(value);
  if (p.success) return null;
  const where = p.error.issues[0].path.join('.');
  console.error(JSON.stringify({ level: 'error', service: 'backend', event: 'weekly_live.channel_results_response', outcome: 'failure', error_class: 'ContractViolation', context: { path: where } }));
  return where;
}

export async function handleChannelResults(req: Request, res: Response) {
  const q = Query.safeParse(req.query ?? {});
  if (!q.success) {
    return res.status(400).json({ error: 'Invalid request', issues: q.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`) });
  }
  const channelId = q.data.channelId ?? configuredChannelId();
  if (!channelId) {
    // Said plainly rather than defaulted to a guess: the wrong channel would read as our own.
    return res.status(400).json({ error: 'No channel to read. Pass ?channelId=UC... or set WEEKLY_LIVE_CHANNEL_ID.' });
  }

  const started = Date.now();

  // The roles come from what was recorded, never from the titles. If this read fails we stop: falling
  // back to "no roles known" would return every Short as unrecorded, which reads as "nothing has been
  // recorded yet" rather than "we could not check" - the same number, the opposite meaning.
  let roleOf: RoleLookup;
  try {
    roleOf = await storedRoleLookup();
  } catch (e) {
    console.error(JSON.stringify({
      level: 'error', service: 'backend', event: 'weekly_live.channel_results', outcome: 'failure', duration_ms: Date.now() - started,
      error_class: e instanceof Error ? e.name : 'Unknown', context: { channelId, stage: 'role_lookup' },
    }));
    return res.status(500).json({ error: 'The posted Shorts could not be read, so the results cannot be grouped by role. Try again.' });
  }

  let out: ChannelResults;
  // Only the read is guarded. A contract violation is our own bug and must not be reported as
  // "YouTube is over its limit", which would send a reader to the wrong place entirely.
  try {
    out = await runChannelResults({ channelId, withinDays: q.data.withinDays, maxPages: q.data.maxPages }, { roleOf });
  } catch (e) {
    console.error(JSON.stringify({
      level: 'error', service: 'backend', event: 'weekly_live.channel_results', outcome: 'failure', duration_ms: Date.now() - started,
      error_class: e instanceof Error ? e.name : 'Unknown', context: { channelId },
    }));
    return res.status(502).json({ error: 'YouTube could not be reached or is over its daily limit. Try again later.' });
  }

  const breach = contractBreach(out);
  if (breach && process.env.NODE_ENV !== 'production') {
    return res.status(500).json({ error: `The channel results response does not match its declared type at ${breach}.` });
  }

  console.log(JSON.stringify({
    level: 'info', service: 'backend', event: 'weekly_live.channel_results', outcome: 'success', duration_ms: Date.now() - started,
    context: { channelId, shorts: out.shorts.length, channelMedian: out.channelMedian, unrecorded: out.unrecorded },
  }));
  return res.json(out);
}
