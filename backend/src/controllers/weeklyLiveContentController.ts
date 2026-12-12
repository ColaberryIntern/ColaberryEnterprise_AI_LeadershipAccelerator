import type { Request, Response } from 'express';
import { z } from 'zod';
import { buildContentPlan, type ContentPlan, type TrendCandidate } from '../services/weeklyLive/content/contentPlan';
import { clipOffsets, ClipOffsetError, type ClipMark } from '../services/weeklyLive/content/clipOffsets';
import { loadPlan, savePlan } from '../services/weeklyLive/content/contentStore';
import { deliverContentPlan } from '../services/weeklyLive/content/contentDeliver';
import { listMoments } from '../services/weeklyLive/moments/moments';
import { isVideoId, recordPosted, SHORT_SLOTS } from '../services/weeklyLive/content/piecePosting';
import { gatherPlanInputs, MAX_STORY_ASKS, MAX_TRENDS } from '../services/weeklyLive/content/planInputs';
import { STORY_KINDS, type Slot } from '../services/weeklyLive/shorts/shortMix';
import type { StoryProof } from '../services/weeklyLive/shorts/buzzRules';

/**
 * The content plan for a class (WL6.1), behind the Studio. Full administrators only (in the router).
 *
 * GET reads back what is stored. POST assembles this week's four Shorts and saves them, and with
 * `deliver: true` also renders the plan, makes its PDF and posts both on the week's content to-do
 * (WL6.2). Delivery is off by default: building a plan and putting it in front of Piyush are different
 * decisions, and conflating them would mean every regenerate posts a comment.
 *
 * The clip timecodes are the part that is genuinely automatic: give it the recording's start and the
 * moments tapped during class become offsets into the video (WL6.2). The stories and trends can now
 * come either way (WL6.4): pass finished verdicts in `stories`/`trends`, or name what to check in
 * `research` and the buzz rules run here. The two are mutually exclusive, because a hand-typed verdict
 * beside a checked one would leave it unclear which the plan judged.
 *
 * A research run that could not finish NEVER delivers. An absent trend reads exactly like a trend that
 * did not pass, so posting a plan built on a half-failed check would tell Piyush nothing is trending on
 * a day YouTube was over quota. The plan is still built and saved, and the response says what failed.
 *
 * Idempotency: POST upserts on (session, slot), so pressing it twice rewrites the same four rows. A
 * Short that has already moved past 'planned' is never reset; it comes back under skipped so the screen
 * can say the plan on display is not the plan in flight.
 *
 * Failure modes handled: a body that does not match (400 with the field), a recording start that cannot
 * be read (400, because guessing one misplaces every clip), and a database failure (500, nothing
 * half-written, since the save is one transaction). Not handled: two administrators generating at once.
 */

const Proof = z.object({
  id: z.string().max(64).optional(),
  url: z.string().url().max(500),
  title: z.string().max(300).optional(),
  channel: z.string().max(200).optional(),
  description: z.string().max(2000).optional(),
  views: z.number().int().nonnegative().nullable().optional(),
  publishedAt: z.string().max(40).optional(),
  ageDays: z.number().int().optional(),
}).strict();

const Story = z.object({
  label: z.string().min(1).max(200),
  pass: z.boolean(),
  fresh: z.boolean().optional(),
  proof: Proof.nullable().optional(),
}).strict();

const BuzzPart = z.object({
  pass: z.boolean(),
  days: z.number().int().nonnegative(),
  checked: z.number().int().nonnegative(),
  meeting: z.number().int().nonnegative(),
  proof: z.array(Proof).max(20),
}).strict();

const Buzz = z.object({
  pass: z.boolean(),
  topic: BuzzPart,
  likeOurs: BuzzPart,
  reason: z.string().max(500),
  humanCheck: z.string().max(500),
}).strict();

const Body = z.object({
  airDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'must be YYYY-MM-DD'),
  classTopic: z.string().min(1).max(300),
  recordingStart: z.string().min(1).max(40).optional(),
  durationMinutes: z.number().positive().max(600).nullable().optional(),
  stories: z.record(z.enum(STORY_KINDS), Story).optional(),
  trends: z.array(z.object({ label: z.string().min(1).max(200), buzz: Buzz }).strict()).max(10).optional(),
  /** Name the trends and stories to check, instead of pasting finished verdicts in above. */
  research: z.object({
    trends: z.array(z.object({
      topic: z.string().min(1).max(80),
      names: z.array(z.string().min(1).max(80)).max(10).default([]),
      likeOursQueries: z.array(z.string().min(1).max(120)).max(10).default([]),
    }).strict()).max(MAX_TRENDS).optional(),
    stories: z.array(z.object({
      kind: z.enum(STORY_KINDS),
      label: z.string().min(1).max(120),
      query: z.string().min(1).max(120),
      names: z.array(z.string().min(1).max(80)).max(10).default([]),
    }).strict()).max(MAX_STORY_ASKS).optional(),
  }).strict().optional(),
  /** Render the plan and put it on the week's content to-do. Off unless asked for: building is not posting. */
  deliver: z.boolean().optional(),
  classTitle: z.string().min(1).max(300).optional(),
  episodeLabel: z.string().min(1).max(40).optional(),
  forWhom: z.string().min(1).max(120).optional(),
}).strict();

const log = (event: string, outcome: 'success' | 'failure', context: Record<string, unknown>, errorClass?: string) =>
  JSON.stringify({ level: outcome === 'success' ? 'info' : 'error', service: 'backend', event, outcome, ...(errorClass ? { error_class: errorClass } : {}), context });

/** The plan's shape is the contract this route publishes; a drift is loud in development, logged in production. */
const PlanShape = z.object({
  sessionId: z.string(),
  shorts: z.array(z.object({ slot: z.enum(['A', 'B', 'C', 'D']), role: z.string() }).passthrough()).length(4),
  problems: z.array(z.string()),
  toWrite: z.array(z.string()),
  ready: z.boolean(),
}).passthrough();

function checked(plan: ContentPlan): ContentPlan {
  const p = PlanShape.safeParse(plan);
  if (!p.success) {
    const where = p.error.issues[0].path.join('.');
    if (process.env.NODE_ENV !== 'production') throw Object.assign(new Error(`content plan does not match its type at ${where}`), { name: 'ContractViolation' });
    // eslint-disable-next-line no-console
    console.error(log('weekly_live.content_plan_response', 'failure', { path: where }, 'ContractViolation'));
  }
  return plan;
}

/**
 * Deliver the plan, and report a delivery failure instead of throwing it over the build.
 *
 * The plan is already saved by the time this runs, and that save is worth keeping: a Basecamp outage is
 * not a reason to lose the week's assembled plan. So a failure here comes back in the response with its
 * reason, logged with its error class. Nothing is swallowed. The caller must read `delivery.posted`
 * before telling anyone the plan went out, which is why the field is never absent when deliver was asked
 * for.
 */
async function deliverSafely(plan: ContentPlan, words: { classTitle?: string; episodeLabel?: string; forWhom?: string }) {
  try {
    const { outcome } = await deliverContentPlan({ plan, ...words });
    // eslint-disable-next-line no-console
    console.log(log('weekly_live.content_plan_deliver', outcome.posted ? 'success' : 'failure', {
      sessionId: plan.sessionId,
      posted: outcome.posted,
      ...(outcome.posted ? { todoId: outcome.todoId, commentId: outcome.commentId, revision: outcome.revision } : { reason: outcome.reason, detail: outcome.detail }),
    }, outcome.posted ? undefined : outcome.reason));
    return outcome;
  } catch (e) {
    const errorClass = e instanceof Error ? e.name : 'Unknown';
    // eslint-disable-next-line no-console
    console.error(log('weekly_live.content_plan_deliver', 'failure', { sessionId: plan.sessionId, message: e instanceof Error ? e.message : String(e) }, errorClass));
    return { posted: false as const, reason: 'failed' as const, detail: errorClass };
  }
}

export async function handleGetContentPlan(req: Request, res: Response) {
  const sessionId = String(req.params.id || '');
  try {
    const pieces = await loadPlan(sessionId);
    return res.json({ sessionId, hasPlan: pieces.length > 0, pieces });
  } catch (e) {
    // eslint-disable-next-line no-console
    console.error(log('weekly_live.content_plan_get', 'failure', { sessionId }, e instanceof Error ? e.name : 'Unknown'));
    return res.status(500).json({ error: 'The content plan could not be read. Try again.' });
  }
}

export async function handleBuildContentPlan(req: Request, res: Response) {
  const sessionId = String(req.params.id || '');
  const body = Body.safeParse(req.body ?? {});
  if (!body.success) {
    return res.status(400).json({ error: 'Invalid request', issues: body.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`) });
  }
  const { airDate, classTopic, recordingStart, durationMinutes, stories, trends, research, deliver, classTitle, episodeLabel, forWhom } = body.data;
  if (research && (stories || trends)) {
    return res.status(400).json({ error: 'Send either finished stories and trends, or research to check, not both.' });
  }

  try {
    // Run the checks first, before anything is saved: a ValidationError here (an empty ask, two stories
    // of one kind) is the caller's mistake and must not leave a half-built plan behind.
    let gathered: Awaited<ReturnType<typeof gatherPlanInputs>> | null = null;
    if (research) {
      try {
        gathered = await gatherPlanInputs(research);
      } catch (e) {
        if (e instanceof Error && e.name === 'ValidationError') return res.status(400).json({ error: e.message });
        throw e;
      }
      // eslint-disable-next-line no-console
      console.log(log('weekly_live.content_plan_research', gathered.complete ? 'success' : 'failure', {
        sessionId, checked: gathered.checked, units: gathered.units,
        trends: gathered.trends.length, stories: Object.keys(gathered.stories).length,
        failures: gathered.failures,
      }, gathered.complete ? undefined : 'UpstreamUnavailable'));
    }

    let clips: ClipMark[] = [];
    let dropped = 0;
    if (recordingStart) {
      const moments = await listMoments(sessionId, 200);
      const offsets = clipOffsets(recordingStart, moments, { durationMinutes: durationMinutes ?? null });
      clips = offsets.clips;
      dropped = offsets.dropped.length;
    }

    const plan = checked(buildContentPlan({
      sessionId,
      airDate,
      classTopic,
      clips,
      stories: (gathered ? gathered.stories : stories) as Record<string, StoryProof> | undefined,
      trends: (gathered ? gathered.trends : trends) as TrendCandidate[] | undefined,
    }));

    const result = await savePlan(plan);
    // eslint-disable-next-line no-console
    console.log(log('weekly_live.content_plan_build', 'success', {
      sessionId, clips: clips.length, droppedMoments: dropped,
      problems: plan.problems.length, toWrite: plan.toWrite.length,
      saved: result.saved.length, skipped: result.skipped.length, ready: plan.ready,
    }));
    // An incomplete research run must never be posted: see the note at the top of this file.
    const held = Boolean(deliver && gathered && !gathered.complete);
    const delivery = deliver && !held ? await deliverSafely(plan, { classTitle, episodeLabel, forWhom }) : null;
    if (held) {
      // eslint-disable-next-line no-console
      console.error(log('weekly_live.content_plan_deliver', 'failure', { sessionId, reason: 'research_incomplete', failures: gathered?.failures }, 'UpstreamUnavailable'));
    }
    return res.json({
      plan, saved: result.saved, skipped: result.skipped, droppedMoments: dropped, delivery,
      ...(gathered ? { research: { checked: gathered.checked, units: gathered.units, failures: gathered.failures, complete: gathered.complete } } : {}),
      ...(held ? { deliveryHeld: 'The research did not finish, so the plan was saved but not posted. Fix the failures and build it again.' } : {}),
    });
  } catch (e) {
    if (e instanceof ClipOffsetError) return res.status(400).json({ error: e.message });
    // eslint-disable-next-line no-console
    console.error(log('weekly_live.content_plan_build', 'failure', { sessionId }, e instanceof Error ? e.name : 'Unknown'));
    return res.status(500).json({ error: 'The content plan could not be built. Try again.' });
  }
}

/**
 * Record which video a planned Short went out as (WL6.3).
 *
 * This is the one fact the channel read cannot work out for itself. It will not guess a Short's format
 * from its title - a title-matching version left 14 of 26 Shorts unplaced and inverted the answer - so
 * until somebody records the video id, a result cannot be grouped by role. Piyush or Sohail posts the
 * Short, pastes the id, and from then on the week's numbers can be read by format.
 *
 * Idempotency: recording the same id twice changes nothing and reports 'unchanged'. A different id over
 * one already stored is accepted, reported as 'replaced' with the id it replaced, and logged. A
 * correction has to be possible; a silent overwrite must not be.
 *
 * Failure modes handled: a slot with no planned piece (404, never an insert - a result with no plan is
 * exactly what this must not invent), a video id that is not a YouTube id (400, because a wrong id
 * matches nothing and reads as a Short that simply did no numbers), and a database failure (500, the
 * write being one transaction). Not handled: whether the id is really ours; nothing here calls YouTube.
 */
const PostedBody = z.object({
  // Long enough to hold a pasted link, so the answer can say where the id is in it rather than a
  // generic "invalid request". The id itself is checked next, and only the id is stored.
  videoId: z.string().min(1).max(200),
  postedAt: z.string().min(1).max(40).optional(),
}).strict();

export async function handleRecordPosted(req: Request, res: Response) {
  const sessionId = String(req.params.id || '');
  const slot = String(req.params.slot || '');
  if (!SHORT_SLOTS.includes(slot as Slot)) {
    return res.status(400).json({ error: `Not a Short slot. Use one of ${SHORT_SLOTS.join(', ')}.` });
  }
  const body = PostedBody.safeParse(req.body ?? {});
  if (!body.success) {
    return res.status(400).json({ error: 'Invalid request', issues: body.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`) });
  }
  if (!isVideoId(body.data.videoId)) {
    return res.status(400).json({ error: 'Not a YouTube video id. It is the 11 characters after /shorts/ or ?v= in the link.' });
  }
  let postedAt: Date | undefined;
  if (body.data.postedAt !== undefined) {
    postedAt = new Date(body.data.postedAt);
    if (Number.isNaN(postedAt.getTime())) return res.status(400).json({ error: 'postedAt could not be read as a date.' });
  }

  try {
    const outcome = await recordPosted({ sessionId, pieceKey: slot as Slot, videoId: body.data.videoId, postedAt });
    if (!outcome.recorded) {
      // eslint-disable-next-line no-console
      console.error(log('weekly_live.short_posted', 'failure', { sessionId, slot, reason: outcome.reason }, 'NotFound'));
      return res.status(404).json({ error: outcome.detail });
    }
    // eslint-disable-next-line no-console
    console.log(log('weekly_live.short_posted', 'success', {
      sessionId, slot, videoId: body.data.videoId, change: outcome.change,
      ...(outcome.change === 'replaced' ? { replaced: outcome.previousVideoId } : {}),
      wasStatus: outcome.previousStatus,
    }));
    return res.json({ sessionId, slot, videoId: body.data.videoId, change: outcome.change, replaced: outcome.previousVideoId, wasStatus: outcome.previousStatus });
  } catch (e) {
    if (e instanceof Error && e.name === 'ValidationError') return res.status(400).json({ error: 'Not a YouTube video id.' });
    // eslint-disable-next-line no-console
    console.error(log('weekly_live.short_posted', 'failure', { sessionId, slot }, e instanceof Error ? e.name : 'Unknown'));
    return res.status(500).json({ error: 'The posted video could not be recorded. Try again.' });
  }
}
