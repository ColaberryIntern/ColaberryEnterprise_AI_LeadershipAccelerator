/**
 * Unsubscribe Enforcement Service
 *
 * Handles opt-out lifecycle:
 *   1. STOP keyword detection in SMS replies
 *   2. Lead status update (→ unsubscribed)
 *   3. CampaignLead lifecycle_status update (→ dnd)
 *   4. Cancel all pending/processing ScheduledEmail actions
 *   5. Record UnsubscribeEvent for audit trail
 *   6. Sync DND status to GHL CRM
 */
import { Op } from 'sequelize';
import { Lead, CampaignLead, ScheduledEmail, UnsubscribeEvent } from '../models';
import { logActivity } from './activityService';
import { cancelScheduledMessagesWhere } from './scheduling/cancelScheduledMessage';
import { revokeConsent } from './consentService';
import { redactForLogs } from '../utils/piiRedaction';
import { optOutSuppressesGlobally } from './channelSuppression';

// ---------------------------------------------------------------------------
// STOP keyword detection
// ---------------------------------------------------------------------------

const STOP_PATTERN = /^(STOP|UNSUBSCRIBE|OPT\s*OUT|REMOVE|CANCEL|END|QUIT)\s*$/i;

/**
 * Detect if an SMS body contains an opt-out keyword.
 * Only matches standalone keywords (entire message), not embedded in sentences.
 */
export function detectStopKeyword(body: string): boolean {
  if (!body) return false;
  return STOP_PATTERN.test(body.trim());
}

// ---------------------------------------------------------------------------
// Inbound email unsubscribe-intent detection (Inbox COS scanner)
// ---------------------------------------------------------------------------

// Inbound opt-out DETECTION lives in its own module because it is pure string
// work and must not drag model imports into anything that needs it. Re-exported
// here so existing importers and tests are unchanged.
export {
  topReplyText,
  detectInboxUnsubscribeIntent,
} from './unsubscribe/inboxUnsubscribeIntent';

// ---------------------------------------------------------------------------
// Opt-out processing
// ---------------------------------------------------------------------------

/**
 * Process a lead opt-out across the entire system.
 * This is the single entry point for all unsubscribe actions.
 *
 * @param leadId  - The lead who opted out
 * @param channel - The channel through which opt-out was received (email, sms, voice, all)
 * @param reason  - Human-readable reason or the original message
 * @param source  - Where the opt-out originated (stop_keyword, webhook, admin, system)
 * @param campaignId - The campaign the opt-out is attributed to, when known. Written to the
 *                     audit row so per-campaign reporting can see it (see
 *                     unsubscribe/unsubscribeAttribution.ts). Omitted = unattributed, as before.
 */
export async function processOptOut(
  leadId: number,
  channel: string,
  reason: string,
  source: string = 'system',
  campaignId: string | null = null,
): Promise<{ cancelled: number }> {
  console.log(`[Unsubscribe] Processing opt-out for lead ${leadId} via ${channel}: ${redactForLogs(reason)}`);

  // 1 & 2. Global suppression — ONLY for email and unrecognised channels.
  //
  // §35 D-4. These two writes ignored `channel` entirely, so an SMS STOP set
  // `Lead.status = 'unsubscribed'` and every `CampaignLead` to `dnd`, ending
  // that person's email too. Someone declining texts has not declined email,
  // and under CAN-SPAM's opt-out default email is permitted to everyone.
  //
  // An sms or voice opt-out is still fully recorded below — the
  // `unsubscribe_events` row and the per-channel consent revoke — and
  // `checkLeadSendable(leadId, 'sms')` blocks on it. What no longer happens is
  // the collateral suppression of a channel they said nothing about.
  //
  // Email and any unrecognised value keep today's behaviour exactly: an email
  // unsubscribe IS the primary meaning of `Lead.status = 'unsubscribed'`.
  const suppressGlobally = optOutSuppressesGlobally(channel);

  if (suppressGlobally) {
    await Lead.update(
      { status: 'unsubscribed' } as any,
      { where: { id: leadId } },
    );

    await CampaignLead.update(
      { lifecycle_status: 'dnd' } as any,
      { where: { lead_id: leadId } },
    );
  } else {
    console.log(
      JSON.stringify({
        level: 'info',
        service: 'unsubscribe',
        event: 'opt_out_scoped_to_channel',
        outcome: 'success',
        channel,
        lead_id: leadId,
        note: 'global lead status left intact — other channels remain permitted',
      }),
    );
  }

  // 3. Cancel all pending/processing scheduled actions for this lead
  const cancelled = await cancelPendingActions(leadId);

  // 4. Record the unsubscribe event for audit trail
  await UnsubscribeEvent.create({
    lead_id: leadId,
    channel,
    reason: reason.substring(0, 500),
    source,
    campaign_id: campaignId,
  } as any);

  // 4b. Mirror the opt-out into the consent ledger as `revoked` (TBI P0-3, Phase 2 capture).
  //     Belt-and-suspenders with suppression; the consent gate then blocks on this record too.
  //     Swallow-safe — consent capture must never break the unsubscribe path. 'all'/unknown → all channels.
  const revokeChannel = (['email', 'sms', 'voice'] as const).find((c) => c === channel);
  await revokeConsent({
    subjectType: 'lead',
    subjectId: String(leadId),
    channel: revokeChannel,
    source: `unsubscribe:${source}`,
    evidence: { reason: reason.substring(0, 200), channel_requested: channel },
  }).catch((err) => console.warn('[Unsubscribe] consent revoke failed:', err.message));

  // 5. Log activity
  await logActivity({
    lead_id: leadId,
    type: 'system',
    subject: `Lead opted out via ${channel}`,
    body: reason.substring(0, 200),
    metadata: { channel, source, actions_cancelled: cancelled },
  }).catch((err) => console.warn('[Unsubscribe] Activity log failed:', err.message));

  // 6. Sync DND to GHL (non-blocking)
  syncOptOutToGhl(leadId).catch((err) =>
    console.warn('[Unsubscribe] GHL DND sync failed:', err.message),
  );

  console.log(`[Unsubscribe] Lead ${leadId} opted out. ${cancelled} pending actions cancelled.`);
  return { cancelled };
}

// ---------------------------------------------------------------------------
// Cancel pending actions
// ---------------------------------------------------------------------------

/**
 * Cancel all pending and processing ScheduledEmail actions for a lead.
 * Returns the count of cancelled actions.
 */
export async function cancelPendingActions(leadId: number): Promise<number> {
  // TWO BUGS WERE FIXED HERE, both invisible from the call site.
  //
  // 1. The reason was written to `metadata.cancelled_reason`, a key NOTHING in the codebase
  //    reads. `reconcileExecutions` and `journeyHealth` both read `blocked_reason`, so these
  //    rows recorded a reason and still reported as 'unknown' downstream.
  // 2. Passing a plain object to `update` REPLACES the whole JSONB column, so every other key
  //    on every row this touched was destroyed. The helper merges instead.
  return cancelScheduledMessagesWhere(
    { lead_id: leadId },
    'lead_opted_out',
    { statuses: ['pending', 'processing'] },
  );
}

// ---------------------------------------------------------------------------
// GHL DND sync
// ---------------------------------------------------------------------------

/**
 * Sync the opt-out status to GoHighLevel CRM.
 * Adds a DND tag and note to the GHL contact.
 */
export async function syncOptOutToGhl(leadId: number): Promise<void> {
  try {
    const lead = await Lead.findByPk(leadId, { attributes: ['id', 'ghl_contact_id'] });
    if (!lead || !lead.ghl_contact_id) return;

    const { addContactTag, addContactNote } = require('./ghlService');
    await addContactTag(lead.ghl_contact_id, 'DND');
    await addContactNote(lead.ghl_contact_id, `🚫 Lead opted out — DND applied automatically`);
  } catch (err: any) {
    console.warn('[Unsubscribe] GHL sync error:', err.message);
  }
}
