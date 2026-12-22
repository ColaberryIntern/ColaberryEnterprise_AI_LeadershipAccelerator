/**
 * Unsubscribe attribution: which campaign an opt-out belongs to.
 *
 * WHY THIS EXISTS (2026-12-22, session CC-20261217-vkg4). The signed unsubscribe link every
 * campaign email carries (`/api/unsubscribe?lid=&sig=`) names the lead and nothing else. So the
 * 23 link unsubscribes of 2026-12-08..22 were written to `unsubscribe_events` with
 * `campaign_id = NULL`, and no `interaction_outcomes` row with outcome `unsubscribed` was ever
 * recorded. Every per-campaign stop rule reads that outcome (`campaignHealthScanner`
 * unsubscribe_rate -> `autonomousRampService` max_unsubscribe_rate pause), so those rules
 * measured 0% for every campaign no matter how many people left.
 *
 * The rule: an opt-out belongs to the campaign email the person most recently received, if it
 * was sent within ATTRIBUTION_WINDOW_DAYS. Inferred at opt-out time, rather than carried in the
 * link, so it also covers emails already sitting in inboxes. On prod the 23 historic link
 * unsubscribes all matched a campaign email sent 1.5 to 34 hours earlier.
 *
 * Failure model: both functions are best-effort. Attribution must never block an opt-out, so a
 * lookup failure returns null (logged with error_class) and the opt-out proceeds unattributed,
 * which is exactly the behaviour before this module existed.
 */
import { Op } from 'sequelize';
import { InteractionOutcome, ScheduledEmail } from '../../models';
import { recordOutcome } from '../interactionService';

export const ATTRIBUTION_WINDOW_DAYS = 30;

export interface UnsubscribeAttribution {
  campaignId: string;
  scheduledEmailId: string;
  stepIndex: number;
}

function logFailure(event: string, leadId: number, err: unknown): void {
  console.error(JSON.stringify({
    level: 'error',
    service: 'unsubscribe',
    event,
    outcome: 'failure',
    error_class: 'UpstreamUnavailable',
    lead_id: leadId,
    message: (err as Error)?.message,
  }));
}

/** The campaign email this lead most recently received within the window, or null. */
export async function findUnsubscribeAttribution(
  leadId: number,
  at: Date = new Date(),
): Promise<UnsubscribeAttribution | null> {
  try {
    const since = new Date(at.getTime() - ATTRIBUTION_WINDOW_DAYS * 24 * 3600 * 1000);
    const row = await ScheduledEmail.findOne({
      where: {
        lead_id: leadId,
        status: 'sent',
        channel: 'email',
        campaign_id: { [Op.ne]: null },
        sent_at: { [Op.gt]: since, [Op.lte]: at },
      } as any,
      attributes: ['id', 'campaign_id', 'step_index'],
      order: [['sent_at', 'DESC']],
    }) as any;
    if (!row || !row.campaign_id) return null;
    return { campaignId: row.campaign_id, scheduledEmailId: row.id, stepIndex: row.step_index || 0 };
  } catch (err) {
    logFailure('unsubscribe_attribution_lookup_failed', leadId, err);
    return null;
  }
}

/**
 * Record the `unsubscribed` outcome against the attributed email so the campaign's stop rules
 * count it. Idempotent: one per (scheduled email, outcome), so a retried or repeated opt-out
 * never counts twice. Returns true when a row was written.
 */
export async function recordUnsubscribeOutcome(
  leadId: number,
  attribution: UnsubscribeAttribution,
  source: string,
): Promise<boolean> {
  try {
    const existing = await InteractionOutcome.findOne({
      where: { scheduled_email_id: attribution.scheduledEmailId, outcome: 'unsubscribed' } as any,
      attributes: ['id'],
    });
    if (existing) return false;
    await recordOutcome({
      lead_id: leadId,
      campaign_id: attribution.campaignId,
      scheduled_email_id: attribution.scheduledEmailId,
      channel: 'email',
      step_index: attribution.stepIndex,
      outcome: 'unsubscribed',
      metadata: { source, attribution: 'last_campaign_email' },
    });
    return true;
  } catch (err) {
    logFailure('unsubscribe_outcome_record_failed', leadId, err);
    return false;
  }
}
