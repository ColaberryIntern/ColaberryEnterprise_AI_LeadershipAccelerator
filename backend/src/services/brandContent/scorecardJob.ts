import { randomUUID } from 'crypto';
import { QueryTypes } from 'sequelize';
import { sequelize } from '../../config/database';
import { CENTRAL_TZ, centralDateKey, instantToWallClock } from '../centralDate';
import { blockedSendResult } from '../email/emailPurpose';
import type { SendOnceResult } from '../email/idempotentSend';
import { defaultApprovalDigestDeps } from './approvalDigest';
import { toneProblems } from './approvalDigestMail';
import { sequelizePerformanceStore } from './performanceStore';
import type { ProgramView } from './programStore';
import { sequelizeResultsStore } from './resultsStore';
import { count } from './results';
import { sequelizeProposalStore } from './gridProposalStore';
import { buildScorecard, renderScorecard, type Scorecard, type ScorecardInput } from './scorecard';
import { addDays, isoWeekday } from './zonedTime';

/**
 * BrandScorecard (BE7.3, BCE-31): Monday at 7:00 AM Central, one email per enabled brand about the week that ended Sunday.
 *
 * IDEMPOTENCY, two locks, either one enough: brand_content_scorecards is unique on (brand_id, week_start), and the
 * email_send_ledger is keyed on the recipient, the subject and this event id. The row is written only after the mail was
 * handed over (or the ledger says it was), so a failed mail leaves no row.
 *
 * RETRY AND FAILURE. The cron ticks every 15 minutes from 7:00 to 10:45 on Monday, so a failed send is tried again up to
 * 15 more times and then stops for the week. Each brand runs on its own. After 10:45 nothing is sent: the Results page shows
 * the same numbers at any time. The launch kill switch holds the send. A mail that breaks the tone rules is refused and
 * logged as ContractViolation.
 */
export interface ScorecardDeps {
  now: () => Date;
  programs: () => Promise<ProgramView[]>;
  brandName: (brandId: string) => Promise<string>;
  alreadySent: (brandId: string, weekStart: string) => Promise<boolean>;
  read: (brandId: string, weekStart: string) => Promise<Omit<ScorecardInput, 'brandName' | 'weekStart' | 'resultsUrl'>>;
  /** INSERT ... ON CONFLICT DO NOTHING on (brand_id, week_start). */
  record: (row: { brandId: string; weekStart: string; sentAt: Date; messageRef: string | null; numbers: Scorecard }) => Promise<void>;
  recipientFor: (approverAdminId: string | null) => Promise<{ email: string }>;
  killSwitch: () => Promise<boolean>;
  sendOnce: (id: { recipient: string; subject: string; businessEventId: string; correlationId?: string }, send: () => Promise<{ ok: boolean; messageId?: string; error?: string; errorClass?: string }>) => Promise<SendOnceResult>;
  sendMail: (opts: { to: string; subject: string; text: string }) => Promise<{ messageId?: string } | undefined>;
  appUrl: () => string;
  log: (line: string) => void;
}

export type ScorecardOutcome = 'disabled' | 'not_yet' | 'already_sent' | 'kill_switch' | 'tone_refused' | 'sent' | 'skipped' | 'failed';
export interface ScorecardResult { brand_id: string; week_start: string; outcome: ScorecardOutcome; error_class?: string }

export const scorecardEventId = (brandId: string, weekStart: string): string => `brand-scorecard:${brandId}:${weekStart}`;
export const resultsUrl = (appUrl: string, brandId: string): string => `${appUrl}/admin/marketing/brand-engine?brand=${brandId}&tab=results`;

function line(level: 'info' | 'error', cid: string, outcome: string, context: Record<string, unknown>, errorClass?: string): string {
  return JSON.stringify({
    timestamp: new Date().toISOString(), level, service: 'brand_content', event: 'brand_scorecard', correlation_id: cid, outcome,
    ...(errorClass ? { error_class: errorClass } : {}), context,
  });
}
const classOf = (err: unknown, fallback: string): string => { const n = (err as Error)?.name; return n && n !== 'Error' ? n : fallback; };

async function scorecardFor(program: ProgramView, d: ScorecardDeps, weekStart: string, now: Date, cid: string): Promise<ScorecardResult> {
  const base = { brand_id: program.brand_id, week_start: weekStart };
  if (await d.alreadySent(program.brand_id, weekStart)) return { ...base, outcome: 'already_sent' };
  if (await d.killSwitch()) return { ...base, outcome: 'kill_switch' };
  const brandName = await d.brandName(program.brand_id);
  const url = resultsUrl(d.appUrl(), program.brand_id);
  const card = buildScorecard({ ...(await d.read(program.brand_id, weekStart)), brandName, weekStart, resultsUrl: url });
  const mail = renderScorecard(card, { brandName, resultsUrl: url });
  const problems = toneProblems(mail, mail.quoted);
  if (problems.length) {
    d.log(line('error', cid, 'failure', { ...base, problems }, 'ContractViolation'));
    return { ...base, outcome: 'tone_refused', error_class: 'ContractViolation' };
  }
  const { email } = await d.recipientFor((program.fields.approver_admin_id as string | null | undefined) ?? null);
  const r = await d.sendOnce({ recipient: email, subject: mail.subject, businessEventId: scorecardEventId(program.brand_id, weekStart), correlationId: cid }, async () => {
    try {
      const info = await d.sendMail({ to: email, subject: mail.subject, text: mail.text });
      const blocked = blockedSendResult(info); // a kill-switch block is a hold, never a send
      return blocked ? { ok: false, error: blocked.error, errorClass: blocked.errorClass } : { ok: true, messageId: info?.messageId };
    } catch (err) {
      return { ok: false, error: String((err as Error)?.message ?? err), errorClass: classOf(err, 'MailTransportError') };
    }
  });
  if (r.outcome === 'failed') {
    d.log(line('error', cid, 'failure', base, r.errorClass));
    return { ...base, outcome: 'failed', error_class: r.errorClass };
  }
  if (r.outcome === 'sent' || r.reason === 'already_sent') {
    await d.record({ brandId: program.brand_id, weekStart, sentAt: now, messageRef: r.outcome === 'sent' ? r.messageId ?? null : null, numbers: card });
  }
  d.log(line('info', cid, 'success', { ...base, send: r.outcome, sign_ups: card.results.totals.leads, clicks: card.results.totals.clicks }));
  return { ...base, outcome: r.outcome };
}

export async function runScorecard(d: ScorecardDeps): Promise<ScorecardResult[]> {
  const now = d.now();
  const cid = randomUUID();
  const today = centralDateKey(now.getTime());
  const weekStart = addDays(today, -isoWeekday(today) - 7);
  const due = isoWeekday(today) === 0 && instantToWallClock(now, CENTRAL_TZ).slice(11, 16) >= '07:00';
  const out: ScorecardResult[] = [];
  for (const program of await d.programs()) {
    const base = { brand_id: program.brand_id, week_start: weekStart };
    if (program.fields.enabled !== true) { out.push({ ...base, outcome: 'disabled' }); continue; }
    if (!due) { out.push({ ...base, outcome: 'not_yet' }); continue; }
    try {
      out.push(await scorecardFor(program, d, weekStart, now, cid));
    } catch (err) {
      const errorClass = classOf(err, 'ScorecardError');
      d.log(line('error', cid, 'failure', base, errorClass));
      out.push({ ...base, outcome: 'failed', error_class: errorClass });
    }
  }
  return out;
}

export function defaultScorecardDeps(): ScorecardDeps {
  // Who gets mail, how it goes out, and the kill switch are the evening email's own, so the two can never differ.
  const { now, programs, brandName, recipientFor, killSwitch, sendOnce, sendMail, appUrl, log } = defaultApprovalDigestDeps();
  return {
    now, programs, brandName, recipientFor, killSwitch, sendOnce, sendMail, appUrl, log,
    alreadySent: async (brandId, weekStart) => (await sequelize.query(
      'SELECT 1 FROM brand_content_scorecards WHERE brand_id = :brandId AND week_start = :weekStart',
      { replacements: { brandId, weekStart }, type: QueryTypes.SELECT },
    )).length > 0,
    read: async (brandId, weekStart) => {
      const next = addDays(weekStart, 7);
      // The waiting count is a courtesy line: a failed read is logged and the scorecard still goes, without it.
      const pending = sequelizeProposalStore.pending(brandId).then((ps) => count(ps.map((p) => p.id)), (err: unknown) => {
        log(line('error', randomUUID(), 'partial', { brand_id: brandId, read: 'pending_grid_changes' }, classOf(err, 'ProposalReadError')));
        return count([]);
      });
      const [published, snapshots, clicks, signups, slots, nextSlots, waiting] = await Promise.all([
        sequelizePerformanceStore.published(brandId), sequelizePerformanceStore.snapshots(brandId),
        sequelizeResultsStore.clicks(brandId), sequelizeResultsStore.signups(brandId),
        sequelizeResultsStore.slots(brandId, weekStart, addDays(weekStart, 6)), sequelizeResultsStore.slots(brandId, next, addDays(next, 6)), pending,
      ]);
      return { published, snapshots, clicks, signups, slots, nextSlots, pending: waiting };
    },
    record: async (row) => {
      await sequelize.query(
        `INSERT INTO brand_content_scorecards (brand_id, week_start, sent_at, message_ref, numbers)
         VALUES (:brandId, :weekStart, :sentAt, :messageRef, CAST(:numbers AS JSONB))
         ON CONFLICT (brand_id, week_start) DO NOTHING`,
        { replacements: { ...row, numbers: JSON.stringify(row.numbers) } },
      );
    },
  };
}
