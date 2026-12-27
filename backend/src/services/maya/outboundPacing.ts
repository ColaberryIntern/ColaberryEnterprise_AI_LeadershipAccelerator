import { Op, fn, col, where as sqlWhere } from 'sequelize';
import MayaOutboundApproval from '../../models/MayaOutboundApproval';
import { centralClock, centralDayBounds, formatCentral } from './centralTime';

/**
 * The pacing rules: how fast, how often, and when a message Maya composed may actually leave.
 *
 * ── WHY THIS EXISTS, WITH THE MEASUREMENT ───────────────────────────────────────────────────
 *
 * Ali, 2026-12-04, watching the first real sends: *"I would like to know the schedule of how she
 * sends out her messages. I don't want her sending out messages less than 5 minutes a part. No
 * jumbo sending"*, and then *"The velocity of the queue based on an email every 3 days which
 * makes a rule that can't send out 1 person an email 3 days apart unless it's a response."*
 *
 * He was right from the evidence. The four sends that had happened by then left at 17:40:43,
 * 17:45:07, 17:45:39 and 17:46:22 UTC: gaps of 4m24s, 32s and 44s. Three of the three gaps were
 * under five minutes. Nothing in the system had an opinion about that, because approval was the
 * only gate and a reviewer clicking through a queue paces at the speed of reading, not sending.
 *
 * ── IT REFUSES. IT NEVER DEFERS, AND IT MAY NEVER LEARN TO ──────────────────────────────────
 *
 * The obvious design is to hold a too-early message and release it when the gap has passed. That
 * design is forbidden here and the ban is the point of this comment: a thing that sends a message
 * later, without a person clicking at that moment, is a timer that sends mail. That is exactly
 * `approvalRequestTimeoutJob.ts`, which approved every expired pending row on a fifteen-minute
 * cron and replayed 851 DMs to 52 students between 7 Oct and 12 Nov 2026, one student 37 times.
 *
 * So a refusal here leaves the row exactly where it was - `pending_approval`, undecided, nothing
 * claimed and nothing sent - and tells the reviewer the clock time at which the same click will
 * work. The decision stays a human click. There is no queue, no scheduler and no release.
 *
 * ── THIS APPLIES TO ALI'S OWN CLICKS TOO ────────────────────────────────────────────────────
 *
 * Deliberately. The 32-second gap above was a human clicking Approve, not a machine. A floor that
 * only governed an automated sender would not have prevented a single one of the four sends that
 * prompted the rule. When his click is refused the screen says when the next one is allowed.
 *
 * ── READ ONLY ───────────────────────────────────────────────────────────────────────────────
 *
 * Nothing in this module writes. It counts what has already been delivered and answers yes or no.
 */

/** No two messages leave closer together than this. Ali, 2026-12-04, from measured gaps. */
export const MIN_GAP_MINUTES = 5;

/** One person hears from Maya at most once in this many days, unless they wrote to us. */
export const PER_PERSON_COOLDOWN_DAYS = 3;

/**
 * The most messages that may leave in one Central calendar day.
 *
 * An assumption, logged as one: Ali set the gap and the per-person cadence by number and did not
 * set this. 25 is the ceiling a 5-minute floor allows across a ten-hour window with room to
 * spare, so it binds only when something has gone wrong rather than during normal use. Reversible
 * and local; change it here.
 */
export const DAILY_CEILING = 25;

/**
 * The hours, Central, during which a message may leave. 8:00 AM through 6:59 PM.
 *
 * Also an assumption. The nightly render cron runs at 1:20 AM Central, so without a window the
 * first approval of the morning could put a learner's phone on the nightstand at 1:30 AM. The
 * window is on the SEND, not on the compose, so drafting overnight stays fine.
 */
export const SEND_WINDOW_START_HOUR = 8;
export const SEND_WINDOW_END_HOUR = 19;

/**
 * THE EXPLORER AUTO-SEND LANE (Ali, 2026-12-26).
 *
 * Emailing every Explorer every 3 days is ~555 sends a day (1,661 contactable, measured 2026-12-26);
 * the 5-minute gap allows 132 in the window. Asked how Explorer auto-sends should be paced, Ali chose
 * "1 minute apart": one at a time, never bunched, up to 660 a day. The 5-minute gap and the 25-a-day
 * ceiling stay exactly as they were for a person's click and every other Maya message.
 *
 * The lane is set ONLY inside `autoApproveExplorerOutbound`, which only the auto-approve tick may
 * call (mayaOutboundContainment T13). A click cannot reach it.
 *
 * The two lanes are measured apart (an assumption, logged): an Explorer auto-send is spaced 1 minute
 * from every delivery, while a click is spaced 5 minutes from the last delivery that was NOT an
 * auto-send, and its 25 counts only those. Otherwise a steady 1-a-minute stream would refuse every
 * click all day. The per-person 3-day cadence counts every delivery in both lanes.
 */
export type PacingLane = 'standard' | 'explorer_auto';
export const EXPLORER_AUTO_MIN_GAP_MINUTES = 1;
/** One a minute across the 8:00-19:00 window. */
export const EXPLORER_AUTO_DAILY_CEILING = (SEND_WINDOW_END_HOUR - SEND_WINDOW_START_HOUR) * 60;
/**
 * Leeway on the auto lane's gap, for the tick's own timing (measured 2026-12-27). The tick fires
 * once a minute but lands a fraction of a second either side of the mark, so the next tick often
 * found the last send 59.4 seconds ago, refused it as too soon, and the lane ran at one every two
 * minutes (about 330 a day, not 660). Five seconds covers that jitter; no two auto-sends can leave
 * closer than 55 seconds. The standard lane (a click, every other Maya message) gets no leeway.
 */
export const EXPLORER_AUTO_GAP_SLACK_SECONDS = 5;
/** `decided_by` on every auto-approved row (re-exported as AUTO_APPROVE_DECIDER). */
export const EXPLORER_AUTO_DECIDER = 'setting:maya_explorer_auto_approve';

/**
 * Stricter-only overrides of the four rules above (Ali, 2026-12-22, option A: "dials that can only
 * be set stricter than today's limits"). Used by the auto-approval tick; a person's click passes
 * none and gets the rules exactly as above.
 */
export interface StricterPacing {
  minGapMinutes?: number;
  perPersonDays?: number;
  windowStartHour?: number;
  windowEndHour?: number;
  /** Set only by `autoApproveExplorerOutbound`. Absent = the standard rules. */
  lane?: PacingLane;
}

export interface EffectivePacing {
  gapMinutes: number; cooldownDays: number; startHour: number; endHour: number;
  lane: PacingLane; dailyCeiling: number;
}

/**
 * The rules after the overrides, clamped so nothing can loosen them: a gap or cadence below the
 * constant is raised to it, and the window can only shrink inside 8:00-19:00. This clamp is here,
 * in the rule itself, so a bad stored value or a careless caller still cannot send faster, more
 * often or at other hours than the constants allow. An inverted window means nothing is in it.
 */
export function effectivePacing(s: StricterPacing = {}): EffectivePacing {
  const n = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.trunc(v) : d);
  const lane: PacingLane = s.lane === 'explorer_auto' ? 'explorer_auto' : 'standard';
  const gapFloor = lane === 'explorer_auto' ? EXPLORER_AUTO_MIN_GAP_MINUTES : MIN_GAP_MINUTES;
  return {
    lane,
    dailyCeiling: lane === 'explorer_auto' ? EXPLORER_AUTO_DAILY_CEILING : DAILY_CEILING,
    gapMinutes: Math.max(gapFloor, n(s.minGapMinutes, gapFloor)),
    cooldownDays: Math.max(PER_PERSON_COOLDOWN_DAYS, n(s.perPersonDays, PER_PERSON_COOLDOWN_DAYS)),
    startHour: Math.max(SEND_WINDOW_START_HOUR, n(s.windowStartHour, SEND_WINDOW_START_HOUR)),
    endHour: Math.min(SEND_WINDOW_END_HOUR, n(s.windowEndHour, SEND_WINDOW_END_HOUR)),
  };
}

/** Is this Central hour inside the effective window? */
export function inSendWindow(hour: number, p: EffectivePacing): boolean {
  return hour >= p.startHour && hour < p.endHour;
}

/** Why a send was refused on pacing grounds. Each is a sentence the screen shows. */
export type PacingRefusal =
  | 'sending_too_soon'
  | 'person_contacted_too_recently'
  | 'daily_ceiling_reached'
  | 'outside_send_window';

export interface PacingVerdict {
  allowed: boolean;
  refusal?: PacingRefusal;
  /** What the reviewer is told, verbatim. Says what happened and what to do next. */
  message?: string;
  /** Every rule that was checked and what it measured, for the screen and for the log. */
  checks: PacingCheck[];
}

export interface PacingCheck {
  rule: PacingRefusal;
  /** True when this rule is satisfied. False is the rule that refused. */
  passed: boolean;
  /** Human-readable measurement, for example "last send 44s ago, floor is 5m". */
  detail: string;
  /** Present and true when the rule did not apply to this message at all. */
  exempt?: boolean;
}

export interface PacingDeps {
  now: () => Date;
}

function defaultDeps(): PacingDeps {
  return { now: () => new Date() };
}

/**
 * Is this message a reply to something the person sent us?
 *
 * The exemption Ali named is specifically for a response, and it is specifically from the
 * per-person cadence: somebody who writes in gets an answer, cadence or no cadence. It is NOT a
 * general exemption from pacing - a reply is still subject to the gap, the ceiling and the
 * window - because the rules those enforce are about the shape of our sending, not about whose
 * turn it is to speak.
 *
 * Both shapes are matched because both exist in this repo: `agentEmailReply` is the capability
 * the inbox reply drafter queues under (`agentReplyDraftService.ts`), and `maya_reply:<leadId>`
 * is the composer prefix the Maya reply drafter writes (`mayaReplyDraftService.ts`).
 */
export function isReplyToThem(row: Pick<MayaOutboundApproval, 'capability' | 'composed_by'>): boolean {
  const cap = String(row.capability || '').trim();
  const by = String(row.composed_by || '').trim();
  return cap === 'agentEmailReply' || by.startsWith('maya_reply:');
}

/** The address, lowercased: the key that identifies one human across ref shapes. */
function personKey(address: string): string {
  return String(address || '').trim().toLowerCase();
}

/**
 * Minutes from `past` up to `now`, floored at zero.
 *
 * NOT `Math.abs`, and the difference is a hole this had. With an absolute value, a `delivered_at`
 * in the FUTURE - a skewed clock on the host, a bad backfill, a row written by a process whose
 * time was wrong - reads as an enormous gap and sails through the five-minute floor. The floor
 * would silently stop existing for as long as that row was the most recent one.
 *
 * Clamping to zero fails in the safe direction instead: a future timestamp reads as "sent just
 * now", so the gap refuses and a person is told to wait. `CLAUDE.md`'s Failure-First list names
 * "process clock skewed" as a condition every feature must be broken against; this is that case.
 */
function minutesSince(past: Date, now: Date): number {
  return Math.max(0, now.getTime() - past.getTime()) / 60000;
}

function humanGap(minutes: number): string {
  if (minutes < 1) return `${Math.round(minutes * 60)}s`;
  if (minutes < 60) return `${Math.round(minutes)}m`;
  const h = Math.floor(minutes / 60);
  return `${h}h ${Math.round(minutes - h * 60)}m`;
}

/**
 * The most recent delivery, across every recipient.
 *
 * Keyed on `delivered_at` rather than `decided_at` on purpose: the rule is about the spacing of
 * what the outside world receives, and a decision that failed at the provider sent nothing and
 * must not push the next legitimate send five minutes into the future.
 */
/** The standard lane looks past auto-sends; the auto lane sees every delivery. */
function laneFilter(lane: PacingLane, side: 'gap' | 'ceiling'): Record<string, unknown> {
  if (lane === 'standard') return { [Op.or]: [{ decided_by: null }, { decided_by: { [Op.ne]: EXPLORER_AUTO_DECIDER } }] };
  return side === 'ceiling' ? { decided_by: EXPLORER_AUTO_DECIDER } : {};
}

async function lastDeliveredAt(lane: PacingLane): Promise<Date | null> {
  const row = await MayaOutboundApproval.findOne({
    where: { status: 'sent', delivered_at: { [Op.ne]: null }, ...laneFilter(lane, 'gap') },
    order: [['delivered_at', 'DESC']],
    attributes: ['delivered_at'],
  });
  const at = row?.delivered_at ?? null;
  return at ? new Date(at) : null;
}

/** The most recent delivery to this one person, by address. */
async function lastDeliveredToPerson(address: string): Promise<Date | null> {
  const key = personKey(address);
  if (!key) return null;
  const row = await MayaOutboundApproval.findOne({
    where: {
      status: 'sent',
      delivered_at: { [Op.ne]: null },
      // `lower(recipient_address) = :key` rather than `iLike`: `_` is a LIKE wildcard and an
      // ordinary character in a real address, so an iLike comparison would treat `a_b@x.com` and
      // `axb@x.com` as the same person and suppress a message that should have gone.
      [Op.and]: [sqlWhere(fn('lower', col('recipient_address')), key)],
    },
    order: [['delivered_at', 'DESC']],
    attributes: ['delivered_at'],
  });
  const at = row?.delivered_at ?? null;
  return at ? new Date(at) : null;
}

/** How many messages have been delivered so far in the Central day containing `at`. */
async function deliveredTodayCount(at: Date, lane: PacingLane): Promise<number> {
  const { start, end } = centralDayBounds(at);
  return MayaOutboundApproval.count({
    where: { status: 'sent', delivered_at: { [Op.gte]: start, [Op.lt]: end }, ...laneFilter(lane, 'ceiling') },
  });
}

/**
 * May this message leave right now?
 *
 * Every rule is measured and reported whether or not it refused, because the screen shows the
 * reviewer the whole schedule rather than only the first thing that said no. The verdict refuses
 * on the FIRST failing rule in the order below, which is the order of how surprising a refusal
 * is: the gap is the one a reviewer hits by clicking quickly, the window is the one they hit at
 * 7 AM, and reporting the most specific cause first is what makes the sentence useful.
 */
export async function evaluatePacing(
  row: Pick<MayaOutboundApproval, 'capability' | 'composed_by' | 'recipient_address'>,
  deps: PacingDeps = defaultDeps(),
  stricter: StricterPacing = {},
): Promise<PacingVerdict> {
  const now = deps.now();
  const { gapMinutes: GAP, cooldownDays: DAYS, startHour: START, endHour: END, lane, dailyCeiling: CEILING } = effectivePacing(stricter);
  const reply = isReplyToThem(row);

  const [lastAny, lastToThem, todayCount] = await Promise.all([
    lastDeliveredAt(lane),
    reply ? Promise.resolve(null) : lastDeliveredToPerson(row.recipient_address),
    deliveredTodayCount(now, lane),
  ]);

  const checks: PacingCheck[] = [];

  // 1. The gap between any two sends.
  const gapMinutes = lastAny ? minutesSince(lastAny, now) : Infinity;
  const slackMinutes = lane === 'explorer_auto' ? EXPLORER_AUTO_GAP_SLACK_SECONDS / 60 : 0;
  const gapOk = gapMinutes >= GAP - slackMinutes;
  checks.push({
    rule: 'sending_too_soon',
    passed: gapOk,
    detail: lastAny
      ? `last send ${humanGap(gapMinutes)} ago, floor is ${GAP}m`
      : `nothing has been sent yet, floor is ${GAP}m`,
  });

  // 2. This person's own cadence.
  const cooldownMs = DAYS * 24 * 60 * 60 * 1000;
  const personOk = reply || !lastToThem || now.getTime() - lastToThem.getTime() >= cooldownMs;
  checks.push({
    rule: 'person_contacted_too_recently',
    passed: personOk,
    exempt: reply || undefined,
    detail: reply
      ? `this is a reply to them, so the ${DAYS}-day cadence does not apply`
      : lastToThem
        ? `they last heard from us ${humanGap(minutesSince(lastToThem, now))} ago, cadence is ${DAYS} days`
        : `they have never been sent anything, cadence is ${DAYS} days`,
  });

  // 3. The day's ceiling.
  const ceilingOk = todayCount < CEILING;
  checks.push({
    rule: 'daily_ceiling_reached',
    passed: ceilingOk,
    detail: `${todayCount} sent today, ceiling is ${CEILING}`,
  });

  // 4. The hours.
  const hour = centralClock(now).hour;
  const windowOk = hour >= START && hour < END;
  checks.push({
    rule: 'outside_send_window',
    passed: windowOk,
    detail: `it is ${formatCentral(now)}, window is ${START}:00 to ${END}:00 Central`,
  });

  if (!gapOk) {
    const readyAt = new Date((lastAny as Date).getTime() + GAP * 60000);
    return {
      allowed: false,
      refusal: 'sending_too_soon',
      message: `Not sent: the last message left ${humanGap(gapMinutes)} ago and messages go out at least `
        + `${GAP} minutes apart. Nothing changed. The same click will work at ${formatCentral(readyAt)}.`,
      checks,
    };
  }
  if (!personOk) {
    const readyAt = new Date((lastToThem as Date).getTime() + cooldownMs);
    return {
      allowed: false,
      refusal: 'person_contacted_too_recently',
      message: `Not sent: this person already heard from us within the last ${DAYS} days. `
        + `Nothing changed. They can be contacted again from ${formatCentral(readyAt)}, and a reply to something `
        + 'they send is exempt from this rule.',
      checks,
    };
  }
  if (!ceilingOk) {
    return {
      allowed: false,
      refusal: 'daily_ceiling_reached',
      message: `Not sent: ${todayCount} messages have already gone out today and the ceiling is ${CEILING}. `
        + 'Nothing changed. This can be sent tomorrow.',
      checks,
    };
  }
  if (!windowOk) {
    return {
      allowed: false,
      refusal: 'outside_send_window',
      message: `Not sent: it is ${formatCentral(now)} and messages go out between ${START}:00 `
        + `and ${END}:00 Central. Nothing changed. This can be sent inside those hours.`,
      checks,
    };
  }

  return { allowed: true, checks };
}

/** The rules as stated, for a screen that shows them without having to evaluate anything. */
export function pacingRules(): Record<string, unknown> {
  return {
    min_gap_minutes: MIN_GAP_MINUTES,
    per_person_cooldown_days: PER_PERSON_COOLDOWN_DAYS,
    daily_ceiling: DAILY_CEILING,
    send_window_central: `${SEND_WINDOW_START_HOUR}:00 to ${SEND_WINDOW_END_HOUR}:00`,
    explorer_auto_lane: { min_gap_minutes: EXPLORER_AUTO_MIN_GAP_MINUTES, daily_ceiling: EXPLORER_AUTO_DAILY_CEILING },
    reply_exempt_from: ['person_contacted_too_recently'],
  };
}
