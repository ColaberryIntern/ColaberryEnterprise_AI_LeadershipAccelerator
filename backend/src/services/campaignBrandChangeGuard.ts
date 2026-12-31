// ─── Brand-change guard for campaigns ────────────────────────────────────────
//
// WHY. `checkBrandPreference` cancels a queued send PERMANENTLY when the campaign's brand
// has no preference or consent for the lead. So moving a campaign from one brand to another
// is not a label change: every queued email whose lead never consented to the NEW brand will
// be cancelled the moment the scheduler reaches it. Doing that from a settings dropdown with
// no warning is how a whole sequence disappears.
//
// WHAT IT DOES. Counts the campaign's queued sends that WOULD be blocked under the target
// brand, using the same decision function the send path uses (`decideBrandPreference`), so
// the preview and the real gate cannot disagree about what "blocked" means.
//
// READ-ONLY, deliberately. Only SELECTs. It writes no row, cancels nothing and emits no
// ai_events: it is called from a preview endpoint that an operator may hit on every dropdown
// change, and from the PATCH handler BEFORE the update is saved.
//
// FAILURE MODES. A database error propagates to the caller (the route answers 500 and the
// brand is NOT changed). Unlike the send gate, this must not fail open: a guard that says
// "0 affected" because it could not look is worse than a refused save.

import { Op } from 'sequelize';
import { Campaign, CommunicationPreference, LeadTenantContext, ScheduledEmail } from '../models';
import {
  decideBrandPreference,
  type PreferenceDecision,
  type PreferenceFlags,
} from '../modules/communications/brandPreferenceGate';

/**
 * Statuses that count as "queued". `pending` is the only one the sender claims today;
 * `scheduled` is included because the brief names it and it costs nothing if unused.
 */
export const QUEUED_SEND_STATUSES = ['pending', 'scheduled'] as const;

export interface BrandTarget {
  brand_id: string | null;
  tenant_id: string | null;
}

type BlockedReason = Extract<PreferenceDecision, { allowed: false }>['reason'];

export interface BrandChangeImpact {
  campaign_id: string;
  current_brand_id: string | null;
  new_brand_id: string | null;
  /** True when the target equals the current brand, so nothing would change. */
  unchanged: boolean;
  queued_sends: number;
  /** Queued sends the brand gate would cancel under the new brand. */
  blocked_sends: number;
  blocked_by_reason: Record<BlockedReason, number>;
}

interface QueuedSendRow {
  lead_id: number;
  channel: string | null;
}

function emptyReasons(): Record<BlockedReason, number> {
  return { preference_denies: 0, no_consent: 0, no_relationship: 0 };
}

function gateChannel(channel: string | null): 'email' | 'sms' | 'voice' {
  // Same mapping communicationSafetyService uses when it calls the gate.
  if (channel === 'sms') return 'sms';
  if (channel === 'voice') return 'voice';
  return 'email';
}

/**
 * Count the queued sends a brand change would cancel. Returns null when the campaign does
 * not exist (the caller answers 404).
 */
export async function previewBrandChangeImpact(
  campaignId: string,
  target: BrandTarget,
): Promise<BrandChangeImpact | null> {
  const campaign = (await Campaign.findByPk(campaignId, {
    attributes: ['id', 'brand_id', 'tenant_id', 'settings'],
    raw: true,
  })) as unknown as {
    id: string;
    brand_id: string | null;
    tenant_id: string | null;
    settings: Record<string, unknown> | null;
  } | null;
  if (!campaign) return null;

  const impact: BrandChangeImpact = {
    campaign_id: campaign.id,
    current_brand_id: campaign.brand_id ?? null,
    new_brand_id: target.brand_id,
    unchanged: (campaign.brand_id ?? null) === (target.brand_id ?? null),
    queued_sends: 0,
    blocked_sends: 0,
    blocked_by_reason: emptyReasons(),
  };

  const sends = (await ScheduledEmail.findAll({
    attributes: ['lead_id', 'channel'],
    where: { campaign_id: campaign.id, status: { [Op.in]: [...QUEUED_SEND_STATUSES] } },
    raw: true,
  })) as unknown as QueuedSendRow[];
  impact.queued_sends = sends.length;

  // No change, or a target the gate does not scope (no brand or no tenant): the gate
  // short-circuits to allowed for every send, exactly as it does for a legacy campaign.
  if (impact.unchanged || !target.brand_id || !target.tenant_id || sends.length === 0) {
    return impact;
  }

  const settingsCategory = campaign.settings?.communication_category;
  const category = typeof settingsCategory === 'string' && settingsCategory ? settingsCategory : 'marketing';
  const leadIds = [...new Set(sends.map((s) => s.lead_id))];
  const scope = { tenant_id: target.tenant_id, brand_id: target.brand_id };

  const [prefs, contexts] = await Promise.all([
    CommunicationPreference.findAll({
      attributes: ['lead_id', 'email_allowed', 'sms_allowed', 'voice_allowed'],
      where: { ...scope, category, lead_id: { [Op.in]: leadIds } },
      raw: true,
    }) as unknown as Promise<Array<PreferenceFlags & { lead_id: number }>>,
    LeadTenantContext.findAll({
      attributes: ['lead_id', 'consent_contact'],
      where: { ...scope, lead_id: { [Op.in]: leadIds } },
      raw: true,
    }) as unknown as Promise<Array<{ lead_id: number; consent_contact: boolean }>>,
  ]);

  const prefByLead = new Map(prefs.map((p) => [Number(p.lead_id), p]));
  const ctxByLead = new Map(contexts.map((c) => [Number(c.lead_id), c]));

  for (const send of sends) {
    const leadId = Number(send.lead_id);
    const decision = decideBrandPreference(
      prefByLead.get(leadId) ?? null,
      ctxByLead.get(leadId) ?? null,
      gateChannel(send.channel),
    );
    if (!decision.allowed) {
      impact.blocked_sends += 1;
      impact.blocked_by_reason[decision.reason] += 1;
    }
  }
  return impact;
}
