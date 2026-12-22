/**
 * BrandMissedSlot (BE4.3, BCE-22): nothing unapproved goes out. Every 5 minutes, any slot whose post is not approved
 * (a person's approval of its current revision) by 30 minutes before its time is closed: its queued publishing jobs
 * are cancelled, the slot is marked missed, and the approver gets one email saying so.
 *
 * ORDER IS SAFETY FIRST. The jobs are cancelled and the slot is marked missed before any email is attempted, so a
 * mail failure can never leave a post able to go out. approveSlot (approvalQueue.ts) refuses an approval at or past
 * the same cutoff and on a missed slot, so a post closed here cannot be approved back into the queue at minute 20.
 *
 * IDEMPOTENCY. The slot's state change is the key: markMissed is one conditional UPDATE (only from a state that is
 * not already final), and only the run that wins it sends the reminder, which also goes through the email ledger
 * keyed on the slot. A rerun finds nothing to do.
 *
 * A POST THAT FAILED TO GO OUT (BE7.7, Ali 2026-12-15). An approved post whose sending failed for good reads
 * publish_failed: publishingWorker.ts stops retrying a brand slot's post 30 minutes after its time, and a permanent
 * failure (a revoked sign-in, say) stops at once. The slot is closed the same way, with its own reason and its own
 * email: the post was approved, it did not post, it will not go out late by itself, and the queue is where a new
 * time is picked (rescheduleSlot).
 *
 * FAILURE. Each slot runs on its own: one failing is logged with its error class and the next still runs. A slot
 * whose close fails is found again by the next tick (5 minutes later); slots are looked at for 24 hours after their
 * time, so a backend that was down still closes them when it comes back. A reminder that fails is logged as an error
 * and NOT retried: the slot is already safe, and the queue page shows it as missed.
 */
import { randomUUID } from 'crypto';
import { blockedSendResult } from '../email/emailPurpose';
import { Op, QueryTypes } from 'sequelize';
import { sequelize } from '../../config/database';
import { env } from '../../config/env';
import { ContentItem, ContentPlanSlot, PublishingJob } from '../../models';
import { instantToWallClock, CENTRAL_TZ } from '../centralDate';
import type { SendOnceResult } from '../email/idempotentSend';
import { QUEUE_PATH } from './actionPage';
import { clockLabel, dayLabel, toneProblems } from './approvalDigestMail';
import { ALI_FALLBACK_RECIPIENT } from './linkedInHealthJob';
import { sequelizeProgramStore } from './programStore';
import { BRAND_SLOT_APPROVAL_CUTOFF_MS } from '../content/brandSlotGuard';

/** No approval by this long before the post's time: the slot is missed (BCE-22). Shared with the email links and the composer guard. */
export const APPROVAL_CUTOFF_MS = BRAND_SLOT_APPROVAL_CUTOFF_MS;
/** How long after its time a slot is still looked at (a backend that was down closes it on return). */
export const LOOKBACK_MS = 24 * 3_600_000;
/** States a slot never leaves through this job. */
export const FINAL_STATES = ['missed', 'skipped', 'published'] as const;
/** Item statuses that, with a person's approval, mean the current revision is approved to publish. */
export const APPROVED_STATUSES = ['approved', 'scheduled', 'publishing', 'published', 'partially_published'] as const;

export interface CutoffSlot { id: string; brand_id: string; slot_key: string; scheduled_for: Date; state: string; content_item_id: string | null }
export interface CutoffItem { id: string; status: string; human_approved: boolean }

export const pastCutoff = (scheduledFor: Date, now: Date): boolean => now.getTime() >= scheduledFor.getTime() - APPROVAL_CUTOFF_MS;
/** Approved, sent, and failed with no retry left (BE7.7). Not approved-to-publish: nothing will send it now. */
export const failedToPost = (item: CutoffItem | null): boolean => !!item && item.human_approved === true && item.status === 'publish_failed';
export const isApprovedToPublish = (item: CutoffItem | null): boolean =>
  !!item && item.human_approved === true && (APPROVED_STATUSES as readonly string[]).includes(item.status);

export interface MissedDeps {
  now: () => Date;
  /** Slots with scheduled_for in [now - LOOKBACK, now + CUTOFF] and a state that is not final. */
  dueSlots: (now: Date) => Promise<CutoffSlot[]>;
  item: (id: string) => Promise<CutoffItem | null>;
  /** Cancel the item's pending and retrying jobs. Returns how many. */
  cancelJobs: (itemId: string) => Promise<number>;
  /** Conditional: only from a non-final state. True when this call made the change. */
  markMissed: (slotId: string, reason: string) => Promise<boolean>;
  approverOf: (brandId: string) => Promise<string | null>;
  recipientFor: (approverAdminId: string | null) => Promise<string>;
  brandName: (brandId: string) => Promise<string>;
  killSwitch: () => Promise<boolean>;
  sendOnce: (id: { recipient: string; subject: string; businessEventId: string; correlationId?: string }, send: () => Promise<{ ok: boolean; messageId?: string; error?: string; errorClass?: string }>) => Promise<SendOnceResult>;
  sendMail: (opts: { to: string; subject: string; text: string }) => Promise<{ messageId?: string } | undefined>;
  appUrl: () => string;
  log: (line: string) => void;
  correlationId?: () => string;
}

export type MissedOutcome = 'not_yet' | 'approved' | 'raced' | 'missed';
export interface MissedResult {
  slot_id: string; brand_id: string; outcome: MissedOutcome | 'failed'; jobs_cancelled?: number;
  reminder?: 'sent' | 'skipped' | 'failed' | 'kill_switch' | 'tone_refused'; error_class?: string;
}

export const reminderEventId = (slotId: string) => `brand-missed-slot:${slotId}`;

/** The reminder. Plain text, our words only. `failed`: the post was approved but could not be posted (BE7.7). */
export function reminderMail(brandName: string, scheduledFor: Date, hadPost: boolean, queueUrl: string, failed = false): { subject: string; text: string } {
  const wall = instantToWallClock(scheduledFor, CENTRAL_TZ);
  const day = dayLabel(wall.slice(0, 10));
  const time = clockLabel(wall.slice(11, 16));
  if (failed) {
    return {
      subject: `Did not post: ${brandName}, ${day} at ${time} Central`,
      text: `The ${time} Central post for ${brandName} on ${day} was approved, but posting it failed and it stopped trying. It will not go out late by itself.\n\nPick a new time for it in the queue: ${queueUrl}\n`,
    };
  }
  const why = hadPost ? 'was not approved 30 minutes before its time, so it will not go out' : 'had no post 30 minutes before its time';
  return {
    subject: `Missed: ${brandName}, ${day} at ${time} Central`,
    text: `The ${time} Central post for ${brandName} on ${day} ${why}. The slot is now marked missed.\n\nQueue: ${queueUrl}\n`,
  };
}

function line(level: 'info' | 'error', event: string, cid: string, context: Record<string, unknown>, errorClass?: string): string {
  return JSON.stringify({
    timestamp: new Date().toISOString(), level, service: 'brand_content', event, correlation_id: cid,
    outcome: level === 'error' ? 'failure' : 'success', ...(errorClass ? { error_class: errorClass } : {}), context,
  });
}

async function remind(slot: CutoffSlot, hadPost: boolean, failed: boolean, d: MissedDeps, cid: string): Promise<NonNullable<MissedResult['reminder']>> {
  if (await d.killSwitch()) return 'kill_switch';
  const recipient = await d.recipientFor(await d.approverOf(slot.brand_id));
  const brand = await d.brandName(slot.brand_id);
  const mail = reminderMail(brand, slot.scheduled_for, hadPost, `${d.appUrl()}${QUEUE_PATH}`, failed);
  const problems = toneProblems(mail, [brand]); // the brand's name is data, not our words
  if (problems.length) {
    d.log(line('error', 'brand_missed_slot_tone_refused', cid, { slot_id: slot.id, problems }, 'ContractViolation'));
    return 'tone_refused';
  }
  const r = await d.sendOnce({ recipient, subject: mail.subject, businessEventId: reminderEventId(slot.id), correlationId: cid }, async () => {
    try {
      const info = await d.sendMail({ to: recipient, subject: mail.subject, text: mail.text });
      // Stop guard R5: a kill-switch block (flag on, or unreadable) is a hold, never a send.
      const blocked = blockedSendResult(info);
      if (blocked) return { ok: false, error: blocked.error, errorClass: blocked.errorClass };
      return { ok: true, messageId: info?.messageId };
    } catch (err: unknown) {
      const e = err as Error;
      return { ok: false, error: String(e?.message ?? err), errorClass: e?.name && e.name !== 'Error' ? e.name : 'MailTransportError' };
    }
  });
  if (r.outcome === 'failed') d.log(line('error', 'brand_missed_slot_reminder_failed', cid, { slot_id: slot.id, brand_id: slot.brand_id }, r.errorClass));
  return r.outcome;
}

export async function closeSlot(slot: CutoffSlot, d: MissedDeps, now: Date, cid: string): Promise<MissedResult> {
  const base = { slot_id: slot.id, brand_id: slot.brand_id };
  if (!pastCutoff(slot.scheduled_for, now)) return { ...base, outcome: 'not_yet' };
  const item = slot.content_item_id ? await d.item(slot.content_item_id) : null;
  if (isApprovedToPublish(item)) return { ...base, outcome: 'approved' };

  const jobsCancelled = item ? await d.cancelJobs(item.id) : 0; // safety first: nothing queued can go out
  const failed = failedToPost(item);
  const reason = failed ? 'Approved, but posting failed and it stopped trying.'
    : item ? 'Not approved 30 minutes before its time.' : 'No post 30 minutes before its time.';
  if (!(await d.markMissed(slot.id, reason))) return { ...base, outcome: 'raced', jobs_cancelled: jobsCancelled };
  // An approval racing the cutoff (started before it, finished after our first read) may have queued a job after the
  // cancel above. Missed must mean nothing goes out, so look once more and cancel anything that appeared.
  const lateJobs = item ? await d.cancelJobs(item.id) : 0;
  d.log(line('info', 'brand_slot_missed', cid, { slot_id: slot.id, brand_id: slot.brand_id, had_post: !!item, failed_to_post: failed, item_status: item?.status ?? null, jobs_cancelled: jobsCancelled, late_jobs_cancelled: lateJobs }));
  const reminder = await remind(slot, !!item, failed, d, cid);
  return { ...base, outcome: 'missed', jobs_cancelled: jobsCancelled + lateJobs, reminder };
}

export async function runMissedSlots(d: MissedDeps): Promise<MissedResult[]> {
  const now = d.now();
  const cid = (d.correlationId ?? randomUUID)();
  const out: MissedResult[] = [];
  for (const slot of await d.dueSlots(now)) {
    try {
      out.push(await closeSlot(slot, d, now, cid));
    } catch (err: unknown) {
      const errorClass = (err as Error)?.name && (err as Error).name !== 'Error' ? (err as Error).name : 'MissedSlotError';
      d.log(line('error', 'brand_missed_slot_failed', cid, { slot_id: slot.id, brand_id: slot.brand_id }, errorClass));
      out.push({ slot_id: slot.id, brand_id: slot.brand_id, outcome: 'failed', error_class: errorClass });
    }
  }
  return out;
}

export function defaultMissedDeps(): MissedDeps {
  return {
    now: () => new Date(),
    dueSlots: async (now) => {
      const rows = await ContentPlanSlot.findAll({
        where: {
          scheduled_for: { [Op.gte]: new Date(now.getTime() - LOOKBACK_MS), [Op.lte]: new Date(now.getTime() + APPROVAL_CUTOFF_MS) },
          state: { [Op.notIn]: [...FINAL_STATES] },
        },
        order: [['scheduled_for', 'ASC']],
      });
      return rows.map((r) => ({ id: r.id, brand_id: r.brand_id, slot_key: r.slot_key, scheduled_for: new Date(r.scheduled_for), state: r.state, content_item_id: r.content_item_id }));
    },
    item: async (id) => {
      const i = await ContentItem.findByPk(id);
      return i ? { id: i.id, status: i.status, human_approved: i.human_approved === true } : null;
    },
    cancelJobs: async (itemId) => (await PublishingJob.update(
      { state: 'cancelled', claimed_by: null, claimed_at: null, next_retry_at: null },
      { where: { content_item_id: itemId, state: ['pending', 'retrying'] } },
    ))[0],
    markMissed: async (slotId, reason) => (await ContentPlanSlot.update(
      { state: 'missed', reason },
      { where: { id: slotId, state: { [Op.notIn]: [...FINAL_STATES] } } },
    ))[0] === 1,
    approverOf: async (brandId) => ((await sequelizeProgramStore.getByBrand(brandId))?.fields.approver_admin_id as string | null | undefined) ?? null,
    recipientFor: async (approverAdminId) => {
      if (!approverAdminId) return ALI_FALLBACK_RECIPIENT;
      const rows = await sequelize.query<{ email: string }>('SELECT email FROM admin_users WHERE id = :id', { replacements: { id: approverAdminId }, type: QueryTypes.SELECT });
      return rows[0]?.email ?? ALI_FALLBACK_RECIPIENT;
    },
    brandName: async (brandId) => (await sequelize.query<{ name: string }>('SELECT name FROM brands WHERE id = :brandId', { replacements: { brandId }, type: QueryTypes.SELECT }))[0]?.name ?? 'Your brand',
    killSwitch: async () => (await import('../launchSafety')).isKillSwitchActive(),
    sendOnce: async (id, send) => (await import('../email/idempotentSend')).sendOnce(id, send),
    sendMail: async (opts) => (await import('../emailService')).guardedSendMail(opts, 'automated') as Promise<{ messageId?: string }>,
    appUrl: () => env.frontendUrl.replace(/\/+$/, ''),
    log: (l) => (l.includes('"level":"error"') ? console.error(l) : console.log(l)),
  };
}
