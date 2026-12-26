import { z } from 'zod';
import {
  EXPLORER_AUTO_DAILY_CEILING, EXPLORER_AUTO_DECIDER, EXPLORER_AUTO_MIN_GAP_MINUTES, MIN_GAP_MINUTES,
  PER_PERSON_COOLDOWN_DAYS, SEND_WINDOW_END_HOUR, SEND_WINDOW_START_HOUR, type StricterPacing,
} from '../outboundPacing';
import { ALL_WEEKDAYS, TICK_MINUTES, normalizeDays, type ScheduleDials } from './autoApproveSchedule';

/**
 * The dials for Explorer Growth auto-approval, their hard limits, and the tripwire state.
 *
 * ── WHAT WAS DECIDED ────────────────────────────────────────────────────────────────────────
 *
 * Ali, 2026-12-21: *"Can we add some gauges that can allow me to turn this on and it work by itself
 * under the rules. It can start by bcc'ing me on the email and then I can adjust those controls at
 * my discretion. Add all the rules so I can't accidentally burn myself. Allow the approval of email
 * every 5 minutes based on the auto settings."* Offered four options for the 20-decision /
 * 5-rejection evidence floor, he chose A: keep it, as the lock on the ON switch.
 *
 * So "a person approves every message" stops being absolute for ONE kind of message, Explorer
 * Growth email, and only while this switch is on. Every other rule still applies, and the limits
 * below are clamped on write so no value outside them can be stored, whatever a caller sends.
 *
 * ── THE ONE DEFAULT THAT DIFFERS FROM THE PROPOSAL, AND WHY ─────────────────────────────────
 *
 * The proposal said "minimum quality score 90%, never below 70%". Measured in production on
 * 2026-12-21 across all 3,744 pending Explorer messages: the confidence score runs 31% to 53%,
 * median 32%. It scores the PERSON's engagement and our past agreement, not the message's quality,
 * so at 90% or 70% nothing would ever send. It ships as a dial that starts at 0 (off), range 0-100,
 * so it can be raised once it means something. The message-quality rule is the quality gate, below.
 *
 * ── THE PACING DIALS ARE STRICTER-ONLY (Ali, 2026-12-22, option A) ─────────────────────────
 *
 * The gap between sends, the per-person cadence and the sending window became dials too. Their
 * floors ARE the agreed rules (5 minutes, 3 days, 8:00 to 19:00 Central), so a dial can only move
 * them stricter. `evaluatePacing` clamps them again on use, so even a value that got past these
 * limits could not loosen a rule. They govern the auto-approval tick only; a person's click keeps
 * the rules exactly as agreed. The 25-a-day total is not a separate dial: `dailyCap` is it.
 *
 * ── THE SCHEDULE DIALS (Ali, 2026-12-22: "Days of the week etc... All should be configurable") ─
 *
 * Which days it sends, how often it looks, and whether the day's sends are spread across the window
 * (cap 3 over 8:00-19:00 = 8:00, 11:40, 15:20) instead of bunched at the opening. All stricter-only:
 * adding a day, looking more often or bunching the sends counts as loosening. See autoApproveSchedule.ts.
 *
 * ── EVERY EXPLORER, EVERY 3 DAYS (Ali, 2026-12-26: "yes, build Phase 1 with the daily digest") ─
 *
 * The cap's ceiling is the Explorer auto lane's 660 a day and the gap's floor its 1 minute (Ali chose
 * "1 minute apart"; see outboundPacing.ts). Two new dials:
 *   copyMode     'each' = a copy of every send (the old behavior); 'digest' = one email a day with the
 *                totals and a sample of 10. Going each -> digest is loosening (fewer eyes).
 *   tripPercent  the tripwires switch it off when failed sends, or recipients who became unsendable,
 *                reach this share of the sends over the last 7 days, never fewer than 1. At 15 a day
 *                that is still the first one, exactly as before; at 555 a day one unsubscribe no
 *                longer stops every Explorer's email. Raising it is loosening.
 */

export const AUTO_APPROVE_SETTING = 'maya_explorer_auto_approve';
/** Recorded as `decided_by` on every row this approves. Not a person and deliberately not `system:`. */
export const AUTO_APPROVE_DECIDER = EXPLORER_AUTO_DECIDER;

export const AUTO_APPROVE_LIMITS = Object.freeze({
  dailyCap: { min: 1, max: EXPLORER_AUTO_DAILY_CEILING },
  maxAgeHours: { min: 1, max: 168 },
  minScore: { min: 0, max: 100 },
  minGapMinutes: { min: EXPLORER_AUTO_MIN_GAP_MINUTES, max: 240 },
  perPersonDays: { min: PER_PERSON_COOLDOWN_DAYS, max: 30 },
  windowStartHour: { min: SEND_WINDOW_START_HOUR, max: SEND_WINDOW_END_HOUR - 1 },
  windowEndHour: { min: SEND_WINDOW_START_HOUR + 1, max: SEND_WINDOW_END_HOUR },
  checkEveryMinutes: { min: TICK_MINUTES, max: 60 },
  tripPercent: { min: 1, max: 10 },
});

export type CopyMode = 'each' | 'digest';

export type TripReason = 'auto_send_failed' | 'recipient_became_unsendable' | 'flagged_by_reviewer';

export interface AutoApproveTrip {
  reason: TripReason;
  at: string;
  /** Which row or lead, never an address. */
  detail: string;
}

export interface AutoApproveSettings {
  enabled: boolean;
  /** Most auto-approved sends in one Central day. Every send also counts toward the global ceiling. */
  dailyCap: number;
  /** Send a copy of every auto-approved message to `copyTo`. */
  copyToReviewer: boolean;
  copyTo: string;
  /** 'each' = a copy per send; 'digest' = one daily summary with a sample of 10. */
  copyMode: CopyMode;
  /** Tripwire threshold: percent of the last 7 days' sends, never fewer than 1. */
  tripPercent: number;
  /** A message older than this is left for a person. Newer messages name fewer past dates. */
  maxAgeHours: number;
  /** Minimum confidence score at enqueue, 0 = no minimum. See the header for why 0. */
  minScore: number;
  /** Minutes between any two sends when this tick sends. Never below the Explorer lane's 1. */
  minGapMinutes: number;
  /** Days before the same person may hear from Maya again via this tick. Never below the agreed 3. */
  perPersonDays: number;
  /** Central hours it may send in, start inclusive, end exclusive. Only ever inside 8:00-19:00. */
  windowStartHour: number;
  windowEndHour: number;
  /** Central weekdays it may send on, 0 = Sunday. Empty = never. */
  activeDays: number[];
  /** Look for a message to send every N minutes (a multiple of 5) from the window's opening. */
  checkEveryMinutes: number;
  /** Spread the day's sends evenly across the window, rather than one every gap from the opening. */
  spreadEvenly: boolean;
  /** Set when a tripwire switched it off. Cleared only by a person switching it back on. */
  tripped: AutoApproveTrip | null;
  /** When it was last switched on; tripwires look only at sends after this. */
  enabledAt: string | null;
  updatedBy: string | null;
  updatedAt: string | null;
}

export const AUTO_APPROVE_DEFAULTS: AutoApproveSettings = Object.freeze({
  enabled: false,
  dailyCap: 3,
  copyToReviewer: true,
  copyTo: 'ali@colaberry.com',
  copyMode: 'each',
  tripPercent: 2,
  maxAgeHours: 48,
  minScore: 0,
  minGapMinutes: MIN_GAP_MINUTES,
  perPersonDays: PER_PERSON_COOLDOWN_DAYS,
  windowStartHour: SEND_WINDOW_START_HOUR,
  windowEndHour: SEND_WINDOW_END_HOUR,
  activeDays: [...ALL_WEEKDAYS],
  checkEveryMinutes: TICK_MINUTES,
  spreadEvenly: true,
  tripped: null,
  enabledAt: null,
  updatedBy: null,
  updatedAt: null,
}) as AutoApproveSettings;

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, Math.trunc(n)));

/** Anything stored, made safe: unknown keys dropped, numbers clamped, a bad address replaced. */
export function normalizeSettings(raw: unknown): AutoApproveSettings {
  const src = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const num = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
  const email = typeof src.copyTo === 'string' && z.string().email().safeParse(src.copyTo.trim()).success
    ? src.copyTo.trim().toLowerCase() : AUTO_APPROVE_DEFAULTS.copyTo;
  const trip = src.tripped as AutoApproveTrip | null | undefined;
  const L = AUTO_APPROVE_LIMITS;
  const D = AUTO_APPROVE_DEFAULTS;
  const start = clamp(num(src.windowStartHour, D.windowStartHour), L.windowStartHour.min, L.windowStartHour.max);
  // An end at or before the start would be an empty window; keep at least one hour after the start.
  const end = Math.max(start + 1, clamp(num(src.windowEndHour, D.windowEndHour), L.windowEndHour.min, L.windowEndHour.max));
  return {
    enabled: src.enabled === true,
    dailyCap: clamp(num(src.dailyCap, AUTO_APPROVE_DEFAULTS.dailyCap), AUTO_APPROVE_LIMITS.dailyCap.min, AUTO_APPROVE_LIMITS.dailyCap.max),
    copyToReviewer: src.copyToReviewer !== false,
    copyTo: email,
    copyMode: src.copyMode === 'digest' ? 'digest' : 'each',
    tripPercent: clamp(num(src.tripPercent, D.tripPercent), L.tripPercent.min, L.tripPercent.max),
    maxAgeHours: clamp(num(src.maxAgeHours, AUTO_APPROVE_DEFAULTS.maxAgeHours), AUTO_APPROVE_LIMITS.maxAgeHours.min, AUTO_APPROVE_LIMITS.maxAgeHours.max),
    minScore: clamp(num(src.minScore, AUTO_APPROVE_DEFAULTS.minScore), AUTO_APPROVE_LIMITS.minScore.min, AUTO_APPROVE_LIMITS.minScore.max),
    minGapMinutes: clamp(num(src.minGapMinutes, D.minGapMinutes), L.minGapMinutes.min, L.minGapMinutes.max),
    perPersonDays: clamp(num(src.perPersonDays, D.perPersonDays), L.perPersonDays.min, L.perPersonDays.max),
    windowStartHour: start,
    windowEndHour: end,
    activeDays: normalizeDays(src.activeDays, D.activeDays),
    // Rounded to the 5-minute cron the tick rides on.
    checkEveryMinutes: Math.round(clamp(num(src.checkEveryMinutes, D.checkEveryMinutes), L.checkEveryMinutes.min, L.checkEveryMinutes.max) / TICK_MINUTES) * TICK_MINUTES,
    spreadEvenly: src.spreadEvenly !== false,
    tripped: trip && typeof trip.reason === 'string' ? { reason: trip.reason, at: String(trip.at ?? ''), detail: String(trip.detail ?? '') } : null,
    enabledAt: typeof src.enabledAt === 'string' ? src.enabledAt : null,
    updatedBy: typeof src.updatedBy === 'string' ? src.updatedBy : null,
    updatedAt: typeof src.updatedAt === 'string' ? src.updatedAt : null,
  };
}

/** What a person may send to change the dials. Strict: out-of-range values are a 400, not a clamp. */
export const AutoApproveUpdateSchema = z.object({
  enabled: z.boolean().optional(),
  dailyCap: z.number().int().min(AUTO_APPROVE_LIMITS.dailyCap.min).max(AUTO_APPROVE_LIMITS.dailyCap.max).optional(),
  copyToReviewer: z.boolean().optional(),
  copyTo: z.string().trim().email().max(254).optional(),
  copyMode: z.enum(['each', 'digest']).optional(),
  tripPercent: z.number().int().min(AUTO_APPROVE_LIMITS.tripPercent.min).max(AUTO_APPROVE_LIMITS.tripPercent.max).optional(),
  maxAgeHours: z.number().int().min(AUTO_APPROVE_LIMITS.maxAgeHours.min).max(AUTO_APPROVE_LIMITS.maxAgeHours.max).optional(),
  minScore: z.number().int().min(AUTO_APPROVE_LIMITS.minScore.min).max(AUTO_APPROVE_LIMITS.minScore.max).optional(),
  minGapMinutes: z.number().int().min(AUTO_APPROVE_LIMITS.minGapMinutes.min).max(AUTO_APPROVE_LIMITS.minGapMinutes.max).optional(),
  perPersonDays: z.number().int().min(AUTO_APPROVE_LIMITS.perPersonDays.min).max(AUTO_APPROVE_LIMITS.perPersonDays.max).optional(),
  windowStartHour: z.number().int().min(AUTO_APPROVE_LIMITS.windowStartHour.min).max(AUTO_APPROVE_LIMITS.windowStartHour.max).optional(),
  windowEndHour: z.number().int().min(AUTO_APPROVE_LIMITS.windowEndHour.min).max(AUTO_APPROVE_LIMITS.windowEndHour.max).optional(),
  activeDays: z.array(z.number().int().min(0).max(6)).max(7).optional(),
  checkEveryMinutes: z.number().int().min(AUTO_APPROVE_LIMITS.checkEveryMinutes.min).max(AUTO_APPROVE_LIMITS.checkEveryMinutes.max)
    .refine((n) => n % TICK_MINUTES === 0, { message: `must be a multiple of ${TICK_MINUTES}` }).optional(),
  spreadEvenly: z.boolean().optional(),
}).strict();
export type AutoApproveUpdate = z.infer<typeof AutoApproveUpdateSchema>;

/** Does this update make sending MORE permissive? Those need the stronger authorization. */
export function loosens(current: AutoApproveSettings, u: AutoApproveUpdate): boolean {
  return (u.enabled === true && !current.enabled)
    || (u.dailyCap !== undefined && u.dailyCap > current.dailyCap)
    || (u.maxAgeHours !== undefined && u.maxAgeHours > current.maxAgeHours)
    || (u.minScore !== undefined && u.minScore < current.minScore)
    || (u.copyToReviewer === false && current.copyToReviewer)
    || (u.copyMode === 'digest' && current.copyMode !== 'digest')
    || (u.tripPercent !== undefined && u.tripPercent > current.tripPercent)
    || (u.minGapMinutes !== undefined && u.minGapMinutes < current.minGapMinutes)
    || (u.perPersonDays !== undefined && u.perPersonDays < current.perPersonDays)
    || (u.windowStartHour !== undefined && u.windowStartHour < current.windowStartHour)
    || (u.windowEndHour !== undefined && u.windowEndHour > current.windowEndHour)
    || (u.activeDays !== undefined && u.activeDays.some((d) => !current.activeDays.includes(d)))
    || (u.checkEveryMinutes !== undefined && u.checkEveryMinutes < current.checkEveryMinutes)
    || (u.spreadEvenly === false && current.spreadEvenly);
}

/** The schedule dials, in the shape `autoApproveSchedule.ts` takes. */
export function scheduleDialsOf(s: AutoApproveSettings): ScheduleDials {
  return {
    activeDays: s.activeDays, checkEveryMinutes: s.checkEveryMinutes, spreadEvenly: s.spreadEvenly,
    dailyCap: s.dailyCap, windowStartHour: s.windowStartHour, windowEndHour: s.windowEndHour,
  };
}

/** The pacing dials, in the shape `evaluatePacing` takes (and clamps again). */
export function stricterPacingOf(s: AutoApproveSettings): StricterPacing {
  return {
    minGapMinutes: s.minGapMinutes, perPersonDays: s.perPersonDays,
    windowStartHour: s.windowStartHour, windowEndHour: s.windowEndHour,
  };
}

/** Apply an update. Switching on clears a trip and stamps `enabledAt`; switching off keeps the trip for the record. */
export function applyUpdate(current: AutoApproveSettings, u: AutoApproveUpdate, by: string, now: Date): AutoApproveSettings {
  const turningOn = u.enabled === true && !current.enabled;
  return normalizeSettings({
    ...current,
    ...u,
    tripped: turningOn ? null : current.tripped,
    enabledAt: turningOn ? now.toISOString() : current.enabledAt,
    updatedBy: by,
    updatedAt: now.toISOString(),
  });
}

/** A tripwire fired: off, with the reason kept. */
export function trip(current: AutoApproveSettings, reason: TripReason, detail: string, now: Date): AutoApproveSettings {
  return normalizeSettings({ ...current, enabled: false, tripped: { reason, at: now.toISOString(), detail }, updatedBy: AUTO_APPROVE_DECIDER, updatedAt: now.toISOString() });
}

export async function readAutoApproveSettings(): Promise<AutoApproveSettings> {
  const { getSetting } = await import('../../settingsService');
  return normalizeSettings(await getSetting(AUTO_APPROVE_SETTING));
}

export async function writeAutoApproveSettings(s: AutoApproveSettings, adminId?: string): Promise<void> {
  const { setSetting } = await import('../../settingsService');
  await setSetting(AUTO_APPROVE_SETTING, normalizeSettings(s), adminId);
}
