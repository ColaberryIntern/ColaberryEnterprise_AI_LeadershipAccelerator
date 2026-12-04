/* Open House event-reminder permission. Split out of openHouseCountdown.ts (2026-12-04),
 * which was at the 500-line ceiling; openHouseCountdown re-exports everything here, so
 * importers are unchanged. */
import { QueryTypes } from 'sequelize';
import { sequelize } from '../config/database';

export const EVENT_REMINDER_CATEGORY = 'event_reminder';
/** The source this module writes. A row carrying it (or a source that starts with it, as
 *  the 2026-11 one-off grant script wrote) was written by the system, never by the person. */
export const EVENT_REMINDER_PERMISSION_SOURCE = 'open_house_registration';

/** True when a preference row was written by the system at sign-up rather than chosen by the person. */
export function isSystemWrittenSource(source: string | null | undefined): boolean {
  return typeof source === 'string' && source.startsWith(EVENT_REMINDER_PERMISSION_SOURCE);
}

/**
 * True only when this lead may be called or texted: a phone on file AND a current
 * express consent record for that channel. A countdown call or text is scheduled only
 * for these people, so the queue never fills with sends the consent gate would block.
 * (The scheduler's consent gate still runs again at send time.)
 */
export async function mayContactByPhone(channel: 'voice' | 'sms', leadId: number, phone: string | null | undefined): Promise<boolean> {
  if (!phone || !String(phone).trim()) return false;
  try {
    const { evaluateConsent } = await import('./consentService');
    const d = await evaluateConsent({ channel, leadId, phone });
    return d.verdict === 'allow';
  } catch {
    return false; // fail closed: no consent answer, no call or text
  }
}

export type EventReminderGrant = 'granted' | 'kept_existing' | 'upgraded_sms' | 'no_brand_scope' | 'not_event_reminder' | 'failed';

/**
 * Turn texts on for a SYSTEM-written event_reminder row whose texts are off, when the
 * person's texting consent allows it now. The UPDATE's own WHERE re-checks every
 * condition, so it is idempotent and never touches a row the person chose.
 * Returns true when a row was changed.
 */
export async function upgradeSystemSmsIfAllowed(scope: { leadId: number; tenantId: string; brandId: string; phone: string | null }): Promise<boolean> {
  if (!(await mayContactByPhone('sms', scope.leadId, scope.phone))) return false;
  const [, affected] = await sequelize.query(
    `UPDATE communication_preferences
        SET sms_allowed = TRUE, updated_at = NOW()
      WHERE lead_id = :leadId AND tenant_id = :tenant AND brand_id = :brand AND category = :category
        AND sms_allowed IS FALSE AND source LIKE :sourcePrefix`,
    {
      replacements: { leadId: scope.leadId, tenant: scope.tenantId, brand: scope.brandId, category: EVENT_REMINDER_CATEGORY, sourcePrefix: `${EVENT_REMINDER_PERMISSION_SOURCE}%` },
      type: QueryTypes.UPDATE,
    },
  ) as unknown as [unknown, number];
  return Number(affected) > 0;
}

/**
 * OH1s: registering for an Open House IS asking for that event's reminders, so the
 * registrant gets the brand's `event_reminder` permission for email, and for texts only
 * when they gave express texting consent. Calls stay off (voice is not part of it).
 *
 * A row the PERSON wrote is never overwritten: someone who turned event reminders off
 * keeps them off. Only the event_reminder category is ever granted, never marketing.
 *
 * 2026-12-04: a row the SYSTEM wrote at sign-up is re-evaluated for texts. The texting
 * decision used to be frozen at sign-up, before consent capture had finished, so 85 of
 * the Dec 3 day-of texts were cancelled (brand_preference_denies) for people whose
 * consent allowed texting. Re-evaluation only ever turns texts ON, and only when consent
 * allows it now; it never turns anything off.
 *
 * Never throws (it runs inside the sign-up request).
 */
export async function grantEventReminderPermission(campaignId: string, leadId: number): Promise<EventReminderGrant> {
  try {
    const rows = await sequelize.query<{ tenant_id: string | null; brand_id: string | null; category: string | null; phone: string | null }>(
      `SELECT c.tenant_id, c.brand_id, c.settings->>'communication_category' AS category,
              (SELECT l.phone FROM leads l WHERE l.id = :leadId) AS phone
         FROM campaigns c WHERE c.id = :campaignId`,
      { replacements: { campaignId, leadId }, type: QueryTypes.SELECT },
    );
    const c = rows[0];
    if (!c || !c.tenant_id || !c.brand_id) return 'no_brand_scope';
    if (c.category !== EVENT_REMINDER_CATEGORY) return 'not_event_reminder';
    const existing = await sequelize.query<{ source: string | null; sms_allowed: boolean | null }>(
      `SELECT source, sms_allowed FROM communication_preferences
        WHERE lead_id = :leadId AND tenant_id = :tenant AND brand_id = :brand AND category = :category LIMIT 1`,
      { replacements: { leadId, tenant: c.tenant_id, brand: c.brand_id, category: EVENT_REMINDER_CATEGORY }, type: QueryTypes.SELECT },
    );
    if (existing.length) {
      const row = existing[0];
      if (isSystemWrittenSource(row?.source) && row?.sms_allowed === false
        && (await upgradeSystemSmsIfAllowed({ leadId, tenantId: c.tenant_id, brandId: c.brand_id, phone: c.phone }))) {
        return 'upgraded_sms';
      }
      return 'kept_existing';
    }
    const { setBrandPreference } = await import('../modules/communications/brandPreferenceGate');
    await setBrandPreference({
      leadId, tenantId: c.tenant_id, brandId: c.brand_id, category: EVENT_REMINDER_CATEGORY,
      emailAllowed: true,
      smsAllowed: await mayContactByPhone('sms', leadId, c.phone),
      voiceAllowed: false,
      source: EVENT_REMINDER_PERMISSION_SOURCE,
    });
    return 'granted';
  } catch (err: any) {
    console.error('[OpenHouseCountdown] event-reminder permission failed (sign-up unaffected):', err?.message);
    return 'failed';
  }
}
