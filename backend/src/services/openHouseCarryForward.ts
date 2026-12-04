/**
 * Carry-forward invites (Ali, 2026-12-04: "Fix all three in one PR and proceed with
 * recommendations"; recommendation A: send the missed group to the next Open House's invite list).
 *
 * Problem: someone who registered for an Open House and did not come gets the missed follow-up
 * (catch-up, then an invite to the NEXT Open House). If they do not register for that one, the
 * follow-up ends and nothing else ever reaches them: their outreach series was cancelled when
 * they registered, and they are not put back.
 *
 * What this does, hourly: when the next Open House is CARRY_MIN_DAYS to CARRY_MAX_DAYS away,
 * book ONE invite email (the approved 'invite' copy, Maya's follow-up campaign) for each person
 * whose latest Open House follow-up was on the missed track, who:
 *   - is not registered for that next Open House, and is not staff;
 *   - is not unsubscribed, not removed from the follow-up campaign, has not paid;
 *   - attended no later Open House;
 *   - has nothing pending from the Open House campaigns and was not emailed by them in the last
 *     RECENT_TOUCH_DAYS days (so the follow-up's own invite to that event is never doubled);
 *   - is not in another running campaign (one campaign at a time; never pulled out of one);
 *   - has had fewer than MAX_CARRY_FORWARDS carry-forward invites, and none for this event.
 * Send time: 10:00 AM Central seven days before the event, or now when that has passed.
 *
 * Idempotency: one invite per (lead, upcoming session), checked inside a transaction holding an
 * advisory lock per upcoming session. Re-running books nothing new. The scheduler's own gates
 * (consent, suppression, paid stop, send window) still run at send time.
 * Failure modes: no upcoming event in the window, campaign not active, no invite step: nothing
 * booked, outcome says why. A per-person failure is counted and logged; the rest continue.
 */
import { QueryTypes } from 'sequelize';
import { sequelize } from '../config/database';
import { classInstant, formatCentralClock } from './centralDate';
import { longSessionDate } from './email/sessionReminderEmail';
import { followupStepCopy, firstNameOf, screenFollowupCopy, OPEN_HOUSE_SIGNUP_URL } from './openHouseFollowupCopy';
import { findFollowupCampaign, followupAiNotes, hasPaidMembership, FOLLOWUP_SEND_CLOCK } from './openHouseFollowup';
import type { SequenceStep } from '../models/FollowUpSequence';

export const CARRY_MIN_DAYS = 4;
export const CARRY_MAX_DAYS = 8;
export const CARRY_LEAD_DAYS = 7;
export const RECENT_TOUCH_DAYS = 5;
/** At most this many carry-forward invites per person, ever (assumption, logged in the PR). */
export const MAX_CARRY_FORWARDS = 2;

type Log = (event: string, context?: Record<string, unknown>) => void;
const defaultLog: Log = (event, context = {}) => {
  process.stdout.write(`${JSON.stringify({ timestamp: new Date().toISOString(), level: 'info', service: 'open-house-carry-forward', event, ...context })}\n`);
};

export interface UpcomingOpenHouse { id: string; session_date: string; start_time: string; open_house_event_id: string }

/** 10:00 AM Central CARRY_LEAD_DAYS before the event, or now when that has passed. */
export function carryForwardSendAt(eventDate: string, now: Date): Date {
  const d = new Date(`${eventDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - CARRY_LEAD_DAYS);
  const at = classInstant(d.toISOString().slice(0, 10), FOLLOWUP_SEND_CLOCK);
  return Number.isNaN(at.getTime()) || at.getTime() < now.getTime() ? now : at;
}

/** The invite step of the follow-up sequence (copy_key 'invite'), or null. */
export function inviteStep(steps: SequenceStep[] | null | undefined): { index: number; step: SequenceStep } | null {
  const list = Array.isArray(steps) ? steps : [];
  const index = list.findIndex((s) => s?.copy_key === 'invite');
  return index >= 0 ? { index, step: list[index] } : null;
}

export const UPCOMING_SQL = `
SELECT id, session_date::text AS session_date, start_time, open_house_event_id FROM live_sessions
 WHERE open_house_event_id IS NOT NULL AND status IN ('scheduled', 'live')
   AND session_date BETWEEN CAST(:today AS date) + CAST(:minDays AS int) AND CAST(:today AS date) + CAST(:maxDays AS int)
 ORDER BY session_date, start_time LIMIT 1`;

export const CARRY_CANDIDATES_SQL = `
WITH last_missed AS (
  SELECT DISTINCT ON (se.lead_id) se.lead_id, LOWER(se.to_email) AS email, se.metadata->>'event_date' AS event_date,
         se.metadata->>'event_session_id' AS from_session_id
    FROM scheduled_emails se
   WHERE se.campaign_id = :fu AND se.metadata->>'followup_track' = 'missed'
     AND COALESCE(se.metadata->>'reclassified', '') <> 'true' AND se.metadata ? 'event_date'
     AND se.metadata->>'event_date' < :upcomingDate AND se.to_email IS NOT NULL
   ORDER BY se.lead_id, se.metadata->>'event_date' DESC
)
SELECT m.lead_id, m.email, m.event_date, m.from_session_id, l.name
  FROM last_missed m JOIN leads l ON l.id = m.lead_id
 WHERE m.email NOT LIKE '%@colaberry.com'
   AND COALESCE(l.status, '') NOT IN ('unsubscribed', 'do_not_contact', 'bounced')
   AND NOT EXISTS (SELECT 1 FROM open_house_registrations r WHERE r.event_id = :upcomingEvent AND r.email_lower = m.email)
   AND NOT EXISTS (SELECT 1 FROM campaign_leads cl WHERE cl.campaign_id = :fu AND cl.lead_id = m.lead_id AND cl.status = 'removed')
   AND NOT EXISTS (SELECT 1 FROM scheduled_emails a WHERE a.campaign_id = :fu AND a.lead_id = m.lead_id
                    AND a.metadata->>'followup_track' = 'attended' AND a.metadata->>'event_date' > m.event_date)
   AND NOT EXISTS (SELECT 1 FROM scheduled_emails s WHERE s.lead_id = m.lead_id AND s.campaign_id IN (:fu, :cd)
                    AND (s.status IN ('pending', 'processing', 'paused')
                         OR (s.status = 'sent' AND s.sent_at > CAST(:now AS timestamptz) - CAST(:recentDays AS int) * INTERVAL '1 day')))
   AND NOT EXISTS (SELECT 1 FROM scheduled_emails s WHERE s.lead_id = m.lead_id AND s.campaign_id = :fu
                    AND s.metadata->>'carry_forward_for' = CAST(:upcomingSid AS text))
   AND (SELECT count(*) FROM scheduled_emails s WHERE s.lead_id = m.lead_id AND s.campaign_id = :fu
         AND s.metadata ? 'carry_forward_for') < CAST(:maxCarry AS int)
 ORDER BY m.lead_id`;

export interface CarryForwardResult {
  outcome: 'booked' | 'dry_run' | 'no_campaign' | 'not_active' | 'no_upcoming' | 'no_invite_step' | 'no_countdown_campaign';
  upcoming_date: string | null; candidates: number; booked: number; paid: number; held_in_other_campaign: number; screened_out: number; errors: number;
}

const result0 = (outcome: CarryForwardResult['outcome'], upcoming: string | null = null): CarryForwardResult =>
  ({ outcome, upcoming_date: upcoming, candidates: 0, booked: 0, paid: 0, held_in_other_campaign: 0, screened_out: 0, errors: 0 });

/** Book the carry-forward invites for the next Open House, when it is in the window. Never throws for one person. */
export async function bookCarryForwardInvites(opts: { now?: Date; dryRun?: boolean; log?: Log } = {}): Promise<CarryForwardResult> {
  const now = opts.now ?? new Date();
  const log = opts.log ?? defaultLog;
  const campaign = await findFollowupCampaign();
  if (!campaign || !campaign.sequence_id) return result0('no_campaign');
  if (campaign.status !== 'active') return result0('not_active');
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Chicago' }).format(now);
  const [u] = await sequelize.query<UpcomingOpenHouse>(UPCOMING_SQL, { replacements: { today, minDays: CARRY_MIN_DAYS, maxDays: CARRY_MAX_DAYS }, type: QueryTypes.SELECT });
  if (!u) return result0('no_upcoming');
  const [cd] = await sequelize.query<{ id: string }>(
    `SELECT id FROM campaigns WHERE settings->>'campaign_key' = 'open_house_countdown' AND archived_at IS NULL ORDER BY created_at ASC LIMIT 1`,
    { type: QueryTypes.SELECT },
  );
  if (!cd) return result0('no_countdown_campaign', u.session_date);
  const [seq] = await sequelize.query<{ steps: SequenceStep[] }>(`SELECT steps FROM follow_up_sequences WHERE id = :id`, { replacements: { id: campaign.sequence_id }, type: QueryTypes.SELECT });
  const inv = inviteStep(seq?.steps);
  if (!inv) return result0('no_invite_step', u.session_date);

  const res = result0(opts.dryRun ? 'dry_run' : 'booked', u.session_date);
  const whenLabel = `${longSessionDate(u.session_date)} at ${formatCentralClock(u.session_date, u.start_time)}`;
  const sendAt = carryForwardSendAt(u.session_date, now);
  const { ScheduledEmail, CampaignLead } = await import('../models');
  const { admitToCampaign } = await import('./campaignMembership');

  await sequelize.transaction(async (t) => {
    await sequelize.query(`SELECT pg_advisory_xact_lock(hashtext(:k))`, { replacements: { k: `ohcarry:${u.id}` }, transaction: t });
    const people = await sequelize.query<{ lead_id: number; email: string; event_date: string; from_session_id: string | null; name: string | null }>(CARRY_CANDIDATES_SQL, {
      replacements: { fu: campaign.id, cd: cd.id, upcomingDate: u.session_date, upcomingEvent: u.open_house_event_id, upcomingSid: u.id,
        now: now.toISOString(), recentDays: RECENT_TOUCH_DAYS, maxCarry: MAX_CARRY_FORWARDS },
      type: QueryTypes.SELECT, transaction: t,
    });
    res.candidates = people.length;
    for (const p of people) {
      try {
        if (await hasPaidMembership(p.email)) { res.paid += 1; continue; }
        const eventDate = longSessionDate(p.event_date);
        const copy = followupStepCopy({ track: 'missed', firstName: firstNameOf(p.name), eventDate, next: { when_label: whenLabel, registered: false } }, 'invite');
        const problems = copy ? screenFollowupCopy(copy) : ['no copy'];
        if (!copy || problems.length) { res.screened_out += 1; continue; }
        if (opts.dryRun) { res.booked += 1; continue; }
        const admitted = await admitToCampaign(campaign.id, Number(p.lead_id));
        if (!admitted.admitted) { res.held_in_other_campaign += 1; continue; }
        const ai = followupAiNotes({ track: 'missed', eventDate, next: { when_label: whenLabel, registered: false }, replayUrl: null, todayUrl: '', signupUrl: OPEN_HOUSE_SIGNUP_URL, copyKey: 'invite' });
        await sequelize.transaction({ transaction: t }, async (sp) => {
          await ScheduledEmail.create({
            lead_id: p.lead_id, sequence_id: campaign.sequence_id, campaign_id: campaign.id, step_index: inv.index,
            channel: 'email', subject: inv.step.subject || copy.subject, body: copy.body, to_email: p.email, to_phone: null,
            max_attempts: 1, attempts_made: 0, scheduled_for: sendAt, status: 'pending', ai_instructions: inv.step.ai_instructions || null,
            metadata: {
              event_followup: true, followup_track: 'missed', copy_key: 'invite', carry_forward_for: u.id, carried_from_date: p.event_date,
              // event_session_id stays the Open House they MISSED: tagging the upcoming one would make
              // FOLLOWUP_PEOPLE_SQL skip them after it if they do register and come.
              event_session_id: p.from_session_id, event_date: p.event_date, step_goal: inv.step.step_goal || null, ai_tone: inv.step.ai_tone || null,
              stop_if_paid: true, ai_context_notes: [ai.notes, inv.step.ai_context_notes].filter(Boolean).join('\n'),
              allowed_links: ai.allowed, primary_link: ai.primary,
            },
          } as any, { transaction: sp });
          const [cl, created] = await CampaignLead.findOrCreate({
            where: { campaign_id: campaign.id, lead_id: p.lead_id } as any,
            defaults: { campaign_id: campaign.id, lead_id: p.lead_id, status: 'active', total_steps: 1 } as any,
            transaction: sp,
          });
          if (!created && (cl as any).status === 'completed') await cl.update({ status: 'active', completed_at: null } as any, { transaction: sp });
        });
        res.booked += 1;
      } catch (err: any) {
        res.errors += 1;
        log('carry_forward_failed', { outcome: 'failure', error_class: err?.name || 'DatabaseError', context: { lead_id: p.lead_id, message: err?.message } });
      }
    }
  });
  log('carry_forward_invites', { outcome: res.errors ? 'partial' : 'success', context: { upcoming_session_id: u.id, ...res } });
  return res;
}

/** The hourly entry point. Never throws. */
export async function runCarryForwardInvites(opts: { now?: Date; log?: Log } = {}): Promise<CarryForwardResult | null> {
  const log = opts.log ?? defaultLog;
  try { return await bookCarryForwardInvites(opts); } catch (err: any) {
    log('carry_forward_run_failed', { outcome: 'failure', error_class: err?.name || 'Error', context: { message: err?.message } });
    return null;
  }
}
