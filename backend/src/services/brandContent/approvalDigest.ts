/**
 * BrandApprovalDigest (BE4.2, BCE-20): the evening email with tomorrow's posts, one per enabled brand per day.
 * The cron ticks every 15 minutes; a brand's mail goes on the first tick at or after its digest_time_local
 * (default 18:00 Central). Each post gets Approve / Edit / Skip links (BE4.1 action tokens: opening one changes
 * nothing, the confirm page's button decides, once, for this approver, on the revision the mail showed).
 *
 * IDEMPOTENCY (NF-1). Two locks, either one enough on its own:
 *   1. content_approval_digests, unique (brand_id, digest_date): a row means the day's mail went; later ticks stop.
 *   2. email_send_ledger, keyed on (recipient, subject, `brand-approval-digest:<brand>:<date>`): refuses a second
 *      send even if the row write failed after the mail went. The subject does not change during the day.
 * The row is written only after the mail was handed over (or the ledger says it already was), so a mail failure
 * leaves no row and the next tick tries again.
 *
 * FAILURE. Each brand runs on its own: a failure is logged with its error class and the next brand still runs.
 * A failed send is retried by the next tick (every 15 minutes) until midnight Central, when the day changes;
 * nothing is retried past its own day, so the retry count is bounded. Tokens minted for a mail that was not
 * sent are never seen and simply expire. The launch kill switch stops the send (guardedSendMail would answer a
 * blocked send with a stub the ledger would record as sent). A mail whose own wording breaks the tone rules is
 * refused and logged as ContractViolation: that is a code defect, never sent around.
 * NOT HANDLED: a backend that is down all evening sends nothing that day; the queue page still shows every post.
 */
import { randomUUID } from 'crypto';
import { blockedSendResult } from '../email/emailPurpose';
import { QueryTypes } from 'sequelize';
import { sequelize } from '../../config/database';
import { env } from '../../config/env';
import { centralDateKey, instantToWallClock, CENTRAL_TZ } from '../centralDate';
import type { Actor } from '../content/contentWorkflowService';
import type { SendOnceResult } from '../email/idempotentSend';
import { readWeek, type QueueSlot, type QueueWeek } from './approvalQueue';
import { mintActionToken, type MintInput } from './actionTokens';
import { sequelizeTokenStore } from './actionTokenStore';
import { QUEUE_PATH } from './actionPage';
import { isApproved, renderDigest, toneProblems, type DigestEntry, type DigestLinks, type DigestScript } from './approvalDigestMail';
import { ALI_FALLBACK_RECIPIENT } from './linkedInHealthJob';
import { APPROVAL_CUTOFF_MS } from './missedSlot';
import { listPrograms, type ProgramView } from './programStore';
import { slotGrid, type SlotGridProgram } from './slotGrid';
import { addDays, isoWeekday } from './zonedTime';
import { commentSection, type CommentLink } from './commentDigest';

/** Links stop working at the approval cutoff: the same instant BE4.3 marks an unapproved slot missed. */
export const LINK_CUTOFF_MS = APPROVAL_CUTOFF_MS;
export const DEFAULT_DIGEST_TIME = '18:00';

export interface DigestRow { brand_id: string; digest_date: string; sent_at: Date; message_ref: string | null; item_ids: string[] }

export interface DigestDeps {
  now: () => Date;
  programs: () => Promise<ProgramView[]>;
  brandName: (brandId: string) => Promise<string>;
  readWeek: (brandId: string, now: Date, weekStart: string) => Promise<QueueWeek>;
  digestExists: (brandId: string, digestDate: string) => Promise<boolean>;
  /** INSERT ... ON CONFLICT DO NOTHING on (brand_id, digest_date). */
  recordDigest: (row: DigestRow) => Promise<void>;
  recipientFor: (approverAdminId: string | null) => Promise<{ email: string; adminId: string | null }>;
  mint: (input: MintInput, now: Date) => Promise<string>;
  killSwitch: () => Promise<boolean>;
  sendOnce: (id: { recipient: string; subject: string; businessEventId: string; correlationId?: string }, send: () => Promise<{ ok: boolean; messageId?: string; error?: string; errorClass?: string }>) => Promise<SendOnceResult>;
  sendMail: (opts: { to: string; subject: string; text: string }) => Promise<{ messageId?: string } | undefined>;
  appUrl: () => string;
  log: (line: string) => void;
  correlationId?: () => string;
  /** BE6.1: avatar video scripts waiting on Ali, from tomorrow on. Optional so a deps object without it sends as before. */
  scriptsWaiting?: (brandId: string, from: string) => Promise<DigestScript[]>;
  /** BE6.4: links to the brand's recent posts and videos, so Ali reads and answers comments himself. Read only. */
  commentLinks?: (brandId: string, now: Date) => Promise<CommentLink[]>;
}

export type DigestOutcome = 'disabled' | 'not_yet' | 'already_sent' | 'nothing_tomorrow' | 'kill_switch' | 'tone_refused' | 'sent' | 'skipped' | 'failed';
export interface DigestResult { brand_id: string; digest_date: string; outcome: DigestOutcome; all_approved?: boolean; error_class?: string }

export const businessEventId = (brandId: string, digestDate: string) => `brand-approval-digest:${brandId}:${digestDate}`;

/** True once Central wall-clock time has reached the brand's digest time (HH:MM) on this day. */
export function isDue(digestTime: unknown, now: Date): boolean {
  const t = typeof digestTime === 'string' && /^\d{2}:\d{2}$/.test(digestTime) ? digestTime : DEFAULT_DIGEST_TIME;
  return instantToWallClock(now, CENTRAL_TZ).slice(11, 16) >= t;
}

const centralClock = (iso: string): string => instantToWallClock(new Date(iso), CENTRAL_TZ).slice(11, 16);
const DONE = new Set(['skipped', 'missed', 'published']);
const APPROVED = new Set(['approved', 'scheduled']);

/** Which links a slot gets. An approved post can still be edited or skipped; a finished one gets none. */
export function actionsFor(slot: QueueSlot | null): Array<'approve' | 'edit' | 'skip'> {
  if (!slot?.item || DONE.has(slot.state)) return [];
  if (APPROVED.has(slot.state) || slot.state === 'needs_media') return ['edit', 'skip'];
  return ['approve', 'edit', 'skip'];
}

/** Tomorrow's expected posts: the grid's slots, matched to the plan's rows, plus any row the grid does not name. */
export function tomorrowEntries(program: ProgramView, tomorrow: string, week: QueueWeek): Array<Omit<DigestEntry, 'links'>> {
  const weekStart = addDays(tomorrow, -isoWeekday(tomorrow));
  const grid = slotGrid(program.fields as unknown as SlotGridProgram, weekStart).filter((g) => g.local_date === tomorrow);
  const rows = week.week.filter((s) => s.local_date === tomorrow);
  const used = new Set<string>();
  const out: Array<Omit<DigestEntry, 'links'>> = grid.map((g) => {
    const slot = rows.find((r) => r.slot_key === g.slot_key) ?? null;
    if (slot) used.add(slot.id);
    return { grid: { slot_key: g.slot_key, local_time: g.local_time, label: g.label, pillar: g.pillar, format: g.format }, slot };
  });
  for (const r of rows.filter((x) => !used.has(x.id))) {
    out.push({ grid: { slot_key: r.slot_key, local_time: centralClock(r.scheduled_for), label: null, pillar: r.pillar, format: r.format }, slot: r });
  }
  return out.sort((a, b) => a.grid.local_time.localeCompare(b.grid.local_time));
}

function line(level: 'info' | 'warn' | 'error', event: string, correlationId: string, context: Record<string, unknown>, errorClass?: string): string {
  return JSON.stringify({
    timestamp: new Date().toISOString(), level, service: 'brand_content', event, correlation_id: correlationId,
    outcome: level === 'info' ? 'success' : 'failure', ...(errorClass ? { error_class: errorClass } : {}), context,
  });
}

async function digestFor(program: ProgramView, d: DigestDeps, now: Date, cid: string): Promise<DigestResult> {
  const digestDate = centralDateKey(now.getTime());
  const base = { brand_id: program.brand_id, digest_date: digestDate };
  if (!isDue(program.fields.digest_time_local, now)) return { ...base, outcome: 'not_yet' };
  if (await d.digestExists(program.brand_id, digestDate)) return { ...base, outcome: 'already_sent' };

  const tomorrow = addDays(digestDate, 1);
  const week = await d.readWeek(program.brand_id, now, addDays(tomorrow, -isoWeekday(tomorrow)));
  const found = tomorrowEntries(program, tomorrow, week);
  if (found.length === 0) return { ...base, outcome: 'nothing_tomorrow' };
  if (await d.killSwitch()) return { ...base, outcome: 'kill_switch' };

  const who = await d.recipientFor((program.fields.approver_admin_id as string | null | undefined) ?? null);
  const actor: Actor = { adminId: who.adminId, email: who.email };
  const entries: DigestEntry[] = [];
  const nothingToDecide = found.every(isApproved); // the one-line mail carries no links, so mint none
  for (const e of found) {
    const links: DigestLinks = {};
    const slot = e.slot;
    const cutoff = slot ? new Date(new Date(slot.scheduled_for).getTime() - LINK_CUTOFF_MS) : null;
    if (!nothingToDecide && slot?.item && cutoff && cutoff.getTime() > now.getTime()) {
      for (const action of actionsFor(slot)) {
        const raw = await d.mint({ brandId: program.brand_id, slotId: slot.id, itemId: slot.item.id, revision: slot.item.revision, action, actor, notAfter: cutoff }, now);
        links[action] = `${d.appUrl()}/api/content-action/${raw}`;
      }
    }
    entries.push({ ...e, links });
  }

  const brandName = await d.brandName(program.brand_id);
  const scripts = d.scriptsWaiting ? await d.scriptsWaiting(program.brand_id, tomorrow) : [];
  let comments: CommentLink[] = [];
  if (d.commentLinks) {
    // The comment links are a courtesy: a failed read is logged and the email goes without them.
    try { comments = await d.commentLinks(program.brand_id, now); } catch (err) {
      const e = err as { name?: string };
      d.log(line('warn', 'brand_approval_digest_comments_failed', cid, { brand_id: program.brand_id }, e?.name ?? 'UnknownError'));
    }
  }
  const mail = renderDigest({ brandName, date: tomorrow, entries, queueUrl: `${d.appUrl()}${QUEUE_PATH}`, scripts, comments: commentSection(comments) });
  // Data is quoted, not checked: post bodies, image descriptions, video scripts, series names and the brand's own name.
  const quoted = [brandName, ...entries.flatMap((e) => [e.slot?.item?.body ?? '', ...(e.slot?.item?.media ?? []).map((m) => m.alt_text ?? '')]),
    ...scripts.flatMap((x) => [x.script, x.series_name]), ...comments.map((c) => c.label)];
  const problems = toneProblems(mail, quoted);
  if (problems.length) {
    d.log(line('error', 'brand_approval_digest_tone_refused', cid, { brand_id: program.brand_id, digest_date: digestDate, problems }, 'ContractViolation'));
    return { ...base, outcome: 'tone_refused', error_class: 'ContractViolation' };
  }

  const r = await d.sendOnce(
    { recipient: who.email, subject: mail.subject, businessEventId: businessEventId(program.brand_id, digestDate), correlationId: cid },
    async () => {
      try {
        const info = await d.sendMail({ to: who.email, subject: mail.subject, text: mail.text });
        // Stop guard R5: a kill-switch block (flag on, or unreadable) is a hold, never a send.
        const blocked = blockedSendResult(info);
        if (blocked) return { ok: false, error: blocked.error, errorClass: blocked.errorClass };
        return { ok: true, messageId: info?.messageId };
      } catch (err: unknown) {
        const e = err as Error;
        return { ok: false, error: String(e?.message ?? err), errorClass: e?.name && e.name !== 'Error' ? e.name : 'MailTransportError' };
      }
    },
  );
  const itemIds = entries.map((e) => e.slot?.item?.id).filter((x): x is string => !!x);
  if (r.outcome === 'failed') {
    d.log(line('error', 'brand_approval_digest_failed', cid, { brand_id: program.brand_id, digest_date: digestDate }, r.errorClass));
    return { ...base, outcome: 'failed', error_class: r.errorClass };
  }
  if (r.outcome === 'sent' || (r.outcome === 'skipped' && r.reason === 'already_sent')) {
    await d.recordDigest({ brand_id: program.brand_id, digest_date: digestDate, sent_at: now, message_ref: r.outcome === 'sent' ? r.messageId ?? null : null, item_ids: itemIds });
  }
  d.log(line('info', 'brand_approval_digest', cid, { brand_id: program.brand_id, digest_date: digestDate, outcome: r.outcome, posts: entries.length, all_approved: mail.allApproved }));
  return { ...base, outcome: r.outcome, all_approved: mail.allApproved };
}

export async function runApprovalDigest(d: DigestDeps): Promise<DigestResult[]> {
  const now = d.now();
  const cid = (d.correlationId ?? randomUUID)();
  const out: DigestResult[] = [];
  for (const program of await d.programs()) {
    if (program.fields.enabled !== true) { out.push({ brand_id: program.brand_id, digest_date: centralDateKey(now.getTime()), outcome: 'disabled' }); continue; }
    try {
      out.push(await digestFor(program, d, now, cid));
    } catch (err: unknown) {
      const errorClass = (err as Error)?.name && (err as Error).name !== 'Error' ? (err as Error).name : 'DigestError';
      d.log(line('error', 'brand_approval_digest_failed', cid, { brand_id: program.brand_id }, errorClass));
      out.push({ brand_id: program.brand_id, digest_date: centralDateKey(now.getTime()), outcome: 'failed', error_class: errorClass });
    }
  }
  return out;
}

export function defaultApprovalDigestDeps(): DigestDeps {
  return {
    now: () => new Date(),
    programs: listPrograms,
    brandName: async (brandId) => (await sequelize.query<{ name: string }>('SELECT name FROM brands WHERE id = :brandId', { replacements: { brandId }, type: QueryTypes.SELECT }))[0]?.name ?? 'Your brand',
    readWeek: (brandId, now, weekStart) => readWeek(brandId, now, weekStart),
    digestExists: async (brandId, digestDate) => (await sequelize.query(
      'SELECT 1 FROM content_approval_digests WHERE brand_id = :brandId AND digest_date = :digestDate',
      { replacements: { brandId, digestDate }, type: QueryTypes.SELECT },
    )).length > 0,
    recordDigest: async (row) => {
      await sequelize.query(
        `INSERT INTO content_approval_digests (brand_id, digest_date, sent_at, message_ref, item_ids)
         VALUES (:brand_id, :digest_date, :sent_at, :message_ref, CAST(:item_ids AS JSONB))
         ON CONFLICT (brand_id, digest_date) DO NOTHING`,
        { replacements: { ...row, item_ids: JSON.stringify(row.item_ids) } },
      );
    },
    recipientFor: async (approverAdminId) => {
      if (!approverAdminId) return { email: ALI_FALLBACK_RECIPIENT, adminId: null };
      const rows = await sequelize.query<{ email: string }>('SELECT email FROM admin_users WHERE id = :id', { replacements: { id: approverAdminId }, type: QueryTypes.SELECT });
      // An approver id with no admin row: mail Ali, but the links stay bound to the named approver, so they refuse.
      return { email: rows[0]?.email ?? ALI_FALLBACK_RECIPIENT, adminId: approverAdminId };
    },
    mint: (input, now) => mintActionToken(input, sequelizeTokenStore, now),
    killSwitch: async () => (await import('../launchSafety')).isKillSwitchActive(),
    sendOnce: async (id, send) => (await import('../email/idempotentSend')).sendOnce(id, send),
    sendMail: async (opts) => (await import('../emailService')).guardedSendMail(opts, 'automated') as Promise<{ messageId?: string }>,
    appUrl: () => env.frontendUrl.replace(/\/+$/, ''),
    log: (l) => (l.includes('"level":"error"') ? console.error(l) : console.log(l)),
    scriptsWaiting: async (brandId, from) => (await (await import('./videoBriefStore')).sqlBriefStore.waitingScripts(brandId, from))
      .map((b) => ({ local_date: b.local_date, series_name: b.series_name, script: b.script, due_date: b.due_date, blocked_topics: b.blocked_topics })),
    commentLinks: async (brandId, now) => (await import('./commentDigest')).recentCommentLinks(brandId, now),
  };
}
