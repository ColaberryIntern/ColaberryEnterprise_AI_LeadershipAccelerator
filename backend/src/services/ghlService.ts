import { getSetting, getTestOverrides } from './settingsService';
import { resolveGhlAccountForSource } from './leads/ghlAccountRouting';
import { provenanceTagsFor } from './leads/ghlProvenanceTags';
import { tagsNeedingTheirOwnRequest } from './leads/explorerSignupTag';
import { isSyntheticContactEmail } from './leads/syntheticContacts';
import { logActivity } from './activityService';
import Lead from '../models/Lead';
import { redactForLogs } from '../utils/piiRedaction';
import { classifyError } from '../utils/errorClassifier';

// Lazy import (matches alertDeliveryService.ts's convention): avoids pulling
// the full Sequelize/model graph into every ghlService import.
async function emitFailureEvent(params: Parameters<typeof import('./aiEventService').emitAiEvent>[0]): Promise<void> {
  try {
    const { emitAiEvent } = await import('./aiEventService');
    await emitAiEvent(params);
  } catch (err: any) {
    console.error(JSON.stringify({
      level: 'error', service: 'backend', event: 'emit_failure_event_failed',
      outcome: 'failure', error_class: err?.constructor?.name ?? 'Error',
      context: { event_type: params.event_type, message: err?.message },
    }));
  }
}

/* ------------------------------------------------------------------ */
/*  Types                                                              */
/* ------------------------------------------------------------------ */

interface GHLContact {
  id: string;
  email?: string;
  phone?: string;
  firstName?: string;
  lastName?: string;
  companyName?: string;
  tags?: string[];
  customFields?: Array<{ id: string; value: any }>;
}

interface GHLResult {
  success: boolean;
  data?: any;
  error?: string;
}

export interface SyncResult {
  contactId: string | null;
  isTestMode: boolean;
  error?: string;
}

/* ------------------------------------------------------------------ */
/*  Core API helper                                                    */
/* ------------------------------------------------------------------ */

const GHL_BASE = 'https://rest.gohighlevel.com/v1';

async function ghlFetch(
  path: string,
  method: string,
  body?: any,
  /**
   * Per-call credential, used when a lead routes to a non-default sub-account.
   * Omitted by every pre-existing caller, which keeps them on the global key.
   * See leads/ghlAccountRouting.ts.
   */
  apiKeyOverride?: string
): Promise<GHLResult> {
  const apiKey = apiKeyOverride || (await getSetting('ghl_api_key'));
  if (!apiKey) {
    return { success: false, error: 'GHL API key not configured' };
  }

  try {
    const response = await fetch(`${GHL_BASE}${path}`, {
      method,
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${apiKey}`,
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(15000),
    });

    const data: any = await response.json();

    if (!response.ok) {
      console.error(`[GHL] API error ${response.status}:`, data);
      emitFailureEvent({
        event_type: 'ghl_request_failed',
        outcome: 'failure',
        external_system: 'ghl',
        error_class: classifyError({ status: response.status, message: data?.message }),
        metadata: { path, method, message: String(data?.message || JSON.stringify(data)).slice(0, 200) },
      });
      return { success: false, error: data?.message || JSON.stringify(data) };
    }

    return { success: true, data };
  } catch (error: any) {
    console.error('[GHL] Request failed:', error.message);
    emitFailureEvent({
      event_type: 'ghl_request_failed',
      outcome: 'failure',
      external_system: 'ghl',
      error_class: classifyError(error),
      metadata: { path, method, message: String(error?.message || '').slice(0, 200) },
    });
    return { success: false, error: error.message };
  }
}

/* ------------------------------------------------------------------ */
/*  Contact search                                                     */
/* ------------------------------------------------------------------ */

export async function findContactByEmail(email: string, apiKey?: string): Promise<GHLContact | null> {
  const result = await ghlFetch(
    `/contacts/?query=${encodeURIComponent(email)}&limit=1`,
    'GET',
    undefined,
    apiKey
  );

  if (!result.success || !result.data?.contacts?.length) return null;

  const contact = result.data.contacts[0] as GHLContact;

  // GHL V1 query does fuzzy matching — verify exact email match
  if (contact.email?.toLowerCase() !== email.toLowerCase()) {
    console.warn(
      `[GHL] Fuzzy match rejected: searched "${email}", got "${contact.email}" (contact ${contact.id})`
    );
    return null;
  }

  return contact;
}

export async function findContactByPhone(phone: string, apiKey?: string): Promise<GHLContact | null> {
  if (!phone) return null;
  // Normalize to digits only for search
  const digits = phone.replace(/\D/g, '');
  if (digits.length < 10) return null;

  const result = await ghlFetch(
    `/contacts/?query=${encodeURIComponent(phone)}&limit=1`,
    'GET',
    undefined,
    apiKey
  );

  if (!result.success || !result.data?.contacts?.length) return null;

  const contact = result.data.contacts[0] as GHLContact;

  // Verify phone match (normalize both sides to digits)
  const contactDigits = (contact.phone || '').replace(/\D/g, '');
  if (!contactDigits || !contactDigits.endsWith(digits.slice(-10))) {
    console.warn(
      `[GHL] Phone fuzzy match rejected: searched "${phone}", got "${contact.phone}" (contact ${contact.id})`
    );
    return null;
  }

  return contact;
}

/* ------------------------------------------------------------------ */
/*  Contact create                                                     */
/* ------------------------------------------------------------------ */

export async function createContact(
  lead: { name: string; email: string; phone?: string; company?: string; title?: string },
  interestGroup?: string,
  apiKey?: string,
  /**
   * Tags to put on the CREATE payload itself, so the contact carries them the
   * instant it exists rather than after a follow-up request.
   *
   * This matters because GHL's "Contact Created" workflow reads tags at trigger
   * time. A tag applied one request later is a tag that workflow never sees.
   * See `leads/explorerSignupTag.ts` for the case this was built for.
   */
  createTags?: readonly string[]
): Promise<{ success: boolean; contactId?: string; error?: string }> {
  const nameParts = (lead.name || '').trim().split(/\s+/);
  const firstName = nameParts[0] || '';
  const lastName = nameParts.slice(1).join(' ') || '';

  const payload: any = {
    email: lead.email,
    phone: lead.phone || undefined,
  };
  // Only include name/company if provided — avoids overwriting existing GHL contact data in test mode
  if (firstName) payload.firstName = firstName;
  if (lastName) payload.lastName = lastName;
  if (lead.company) payload.companyName = lead.company;
  /**
   * Tags on the create payload: the interest group when there is one, plus any
   * caller-supplied classification tags.
   *
   * `customField` stays tied to `interestGroup` ALONE and is not written for
   * `createTags`. A GHL custom field has to exist in the destination sub-account
   * before anything can be written to it, and writing to one that does not exist
   * fails quietly — so a classification tag must never drag a custom field write
   * along behind it.
   */
  const createPayloadTags = [...(interestGroup ? [interestGroup] : []), ...(createTags ?? [])];
  if (createPayloadTags.length > 0) {
    payload.tags = Array.from(new Set(createPayloadTags));
  }
  if (interestGroup) {
    payload.customField = { interestgroup: interestGroup };
  }

  const result = await ghlFetch('/contacts/', 'POST', payload, apiKey);

  if (!result.success) return { success: false, error: result.error };
  return { success: true, contactId: result.data?.contact?.id };
}

/* ------------------------------------------------------------------ */
/*  Contact update                                                     */
/* ------------------------------------------------------------------ */

export async function updateContact(
  contactId: string,
  fields: Record<string, any>,
  apiKey?: string
): Promise<GHLResult> {
  return ghlFetch(`/contacts/${contactId}`, 'PUT', fields, apiKey);
}

/* ------------------------------------------------------------------ */
/*  Tags                                                               */
/* ------------------------------------------------------------------ */

export async function addContactTag(contactId: string, tag: string, apiKey?: string): Promise<void> {
  const result = await ghlFetch(`/contacts/${contactId}/tags`, 'POST', {
    tags: [tag],
  }, apiKey);
  if (!result.success) {
    console.warn(`[GHL] Failed to add tag "${tag}" to ${contactId}: ${result.error}`);
  }
}

/* ------------------------------------------------------------------ */
/*  Notes                                                              */
/* ------------------------------------------------------------------ */

export async function addContactNote(contactId: string, note: string, apiKey?: string): Promise<void> {
  const result = await ghlFetch(`/contacts/${contactId}/notes/`, 'POST', {
    body: note,
  }, apiKey);
  if (!result.success) {
    console.warn(`[GHL] Failed to add note to ${contactId}: ${result.error}`);
  }
}

/* ------------------------------------------------------------------ */
/*  SMS via custom field (triggers GHL workflow)                        */
/* ------------------------------------------------------------------ */

export async function sendSmsViaGhl(
  contactId: string,
  message: string,
  /**
   * OH1p: the key of the sub-account the contact lives in. A contact id from the School
   * account does not exist in the default (Agent Cory AI) account, so writing it with the
   * default key fails. Omitted by callers that only ever text default-account contacts.
   */
  apiKey?: string,
  /**
   * OH1r: the custom field this sub-account's send-SMS workflow watches. The default account's
   * workflow fires on `cory_sms_composed`; the School account's fires on `support_issue_ticket_4`.
   * Writing a field no workflow watches saves the text and sends nothing.
   */
  smsField: string = 'cory_sms_composed'
): Promise<GHLResult> {
  console.log(`[GHL] Updating ${smsField} for contact ${contactId} (${message.length} chars)`);

  const result = await updateContact(contactId, {
    customField: { [smsField]: message },
  }, apiKey);

  if (result.success) {
    console.log(`[GHL] SMS field ${smsField} updated for contact ${contactId} — triggers GHL workflow`);
  } else {
    console.error(`[GHL] Failed to update ${smsField} for contact ${contactId}: ${result.error}`);
  }
  return result;
}

/* ------------------------------------------------------------------ */
/*  Orchestrator: sync lead to GHL                                     */
/* ------------------------------------------------------------------ */

export async function syncLeadToGhl(
  lead: InstanceType<typeof Lead>,
  interestGroup?: string,
  force = false,
  bypassEnabledCheck = false,
  /**
   * Classification tags for this sync. On a contact we CREATE they ride the
   * create payload (no gap); on a contact we MATCHED they are applied with the
   * provenance tags below, because a returning person's contact already exists
   * and there is no create call to attach them to.
   */
  createTags?: readonly string[]
): Promise<SyncResult> {
  const enabled = await getSetting('ghl_enabled');
  if (!enabled && !bypassEnabledCheck) return { contactId: null, isTestMode: false };

  // Which sub-account this lead belongs in. A source routed to an account that
  // has no key on file yet is withheld rather than falling back to the default,
  // because the default is Agent Cory AI and writing there would put the lead in
  /**
   * A test fixture is not a person, and must never reach a customer-facing CRM.
   *
   * The e2e suite creates real `free_signup` leads in PRODUCTION. On 2026-10-23 the backfill put
   * one into the live school account before anybody noticed, and it had to be deleted by hand.
   * The live path had the same hole: from the moment the sync fires on arrival, every e2e run
   * would create a contact the admissions team might try to call.
   *
   * Checked BEFORE routing, because this is true regardless of which account the lead would have
   * gone to, and withheld in the same shape as every other refusal so it shows up in the same
   * activity log an operator already reads.
   */
  if (isSyntheticContactEmail(lead.email)) {
    const reason = 'synthetic test address, not a real person';
    console.warn(`[GHL] Lead ${lead.id} not synced: ${reason}`);
    await logActivity({
      lead_id: lead.id,
      type: 'system',
      subject: 'GHL Sync Withheld',
      metadata: {
        action: 'ghl_sync',
        status: 'withheld',
        reason: 'synthetic_email',
        source: lead.source || null,
      },
    }).catch(() => {});
    return { contactId: null, isTestMode: false, error: reason };
  }

  // the wrong CRM in front of an outbound dialer. See leads/ghlAccountRouting.ts.
  const route = await resolveGhlAccountForSource(lead.source);
  if (route.status !== 'ready') {
    const reason =
      route.status === 'unconfigured'
        ? `routed to "${route.accountKey}" but ${route.settingKey} is not set`
        : route.status === 'routes_unreadable'
          // T214: a corrupt route map used to fall back to the default account -
          // the dialer CRM - on no evidence. It now withholds, and says why.
          ? `${route.settingKey} is set but unreadable, so the destination is unknown`
          : 'no GHL API key configured';
    console.warn(`[GHL] Lead ${lead.id} not synced: ${reason}`);
    await logActivity({
      lead_id: lead.id,
      type: 'system',
      subject: 'GHL Sync Withheld',
      metadata: {
        action: 'ghl_sync',
        status: 'withheld',
        reason: route.status,
        account: route.status === 'unconfigured' ? route.accountKey : null,
        source: lead.source || null,
      },
    }).catch(() => {});
    return { contactId: null, isTestMode: false, error: reason };
  }
  const apiKey = route.account.apiKey;

  const testOverrides = await getTestOverrides();
  const isTestMode = !!(testOverrides.enabled);
  const effectiveEmail = isTestMode && testOverrides.email
    ? testOverrides.email
    : lead.email;
  const notePrefix = isTestMode ? '[TEST MODE] ' : '';

  try {
    // Force resync: clear old contact ID first
    if (force && lead.ghl_contact_id) {
      await lead.update({ ghl_contact_id: null });
    }

    // If lead already has a real GHL contact, update interest group if provided
    if (lead.ghl_contact_id && !isTestMode && !force) {
      if (interestGroup) {
        await addContactTag(lead.ghl_contact_id, interestGroup, apiKey);
        await updateContact(lead.ghl_contact_id, {
          customField: { interestgroup: interestGroup },
        }, apiKey);
        await logActivity({
          lead_id: lead.id,
          type: 'system',
          subject: 'GHL Interest Group Updated',
          metadata: { action: 'ghl_sync', status: 'updated', ghl_contact_id: lead.ghl_contact_id, interest_group: interestGroup, email: effectiveEmail },
        });
        console.log(`[GHL] Lead ${lead.id} interest group updated to "${interestGroup}" on contact ${lead.ghl_contact_id}`);
      } else {
        await logActivity({
          lead_id: lead.id,
          type: 'system',
          subject: 'GHL Contact Already Linked',
          metadata: { action: 'ghl_sync', status: 'existing', ghl_contact_id: lead.ghl_contact_id, email: effectiveEmail },
        });
      }
      /**
       * Backfill provenance AND classification onto a contact linked BEFORE
       * tagging existed.
       *
       * This path returns early for anyone already synced, so without this a contact created in
       * the window between the sync fix and the tagging would stay unlabelled for ever - and
       * re-running the sync, the obvious remedy, would do nothing. Tags are idempotent in GHL,
       * so a contact that already carries them is unchanged.
       *
       * `tagsNeedingTheirOwnRequest` rather than `provenanceTagsFor` alone, with
       * `contactWasJustCreated: false`, because a lead that already carries a
       * `ghl_contact_id` is by definition a MATCHED contact and never saw a create
       * payload. That helper was written for exactly this case - its own docblock
       * says the matched case "is the one that matters" - but it was only reachable
       * from the bottom of this function, which this branch returns before. So an
       * Explorer sign-up whose lead was already linked got provenance tags and never
       * got `ai-explorer`, silently, and the helper's tests all passed because they
       * call it directly rather than through here.
       *
       * Measured 2026-11-27: 958 of 1,276 Explorer leads already carry a
       * `ghl_contact_id`, so this branch is the common case rather than the edge.
       * Kes saw the result from the GHL side: of 39 contacts created through our
       * sign-up path since 2026-11-23, only 12 carried the tag.
       */
      for (const tag of tagsNeedingTheirOwnRequest(provenanceTagsFor(lead), createTags, false)) {
        // eslint-disable-next-line no-await-in-loop -- GHL v1 has no bulk tag endpoint
        await addContactTag(lead.ghl_contact_id, tag, apiKey).catch((e: unknown) =>
          console.error('[GHL] tag not applied', {
            error_class: e instanceof Error ? e.constructor.name : 'Unknown',
            lead_id: lead.id, tag,
          }));
      }

      return { contactId: lead.ghl_contact_id, isTestMode };
    }

    // Search by email, then fallback to phone
    let contactId: string | null = null;
    let isNewContact = false;
    const existing = await findContactByEmail(effectiveEmail, apiKey);
    if (existing) {
      contactId = existing.id;
      if (interestGroup) {
        await addContactTag(contactId, interestGroup, apiKey);
        await updateContact(contactId, { customField: { interestgroup: interestGroup } }, apiKey);
      }
    }

    // Phone-based dedup fallback — prevent duplicates when email differs but phone matches
    if (!contactId && lead.phone) {
      const phoneMatch = await findContactByPhone(lead.phone, apiKey);
      if (phoneMatch) {
        contactId = phoneMatch.id;
        console.log(`[GHL] Found existing contact by phone ${redactForLogs(lead.phone)}: ${contactId} (email: ${redactForLogs(phoneMatch.email ?? '')})`);
        if (interestGroup) {
          await addContactTag(contactId, interestGroup, apiKey);
          await updateContact(contactId, { customField: { interestgroup: interestGroup } }, apiKey);
        }
      }
    }

    // Create new contact if not found by email or phone
    if (!contactId) {
      const createResult = await createContact(
        {
          name: isTestMode ? '' : lead.name,
          email: effectiveEmail,
          phone: isTestMode && testOverrides.phone ? testOverrides.phone : lead.phone,
          company: isTestMode ? '' : (lead.company || ''),
          title: isTestMode ? '' : (lead.title || ''),
        },
        interestGroup,
        apiKey,
        createTags
      );

      if (!createResult.success) {
        console.error(`[GHL] Failed to create contact for lead ${lead.id}: ${createResult.error}`);
        await logActivity({
          lead_id: lead.id,
          type: 'system',
          subject: 'GHL Sync Failed',
          metadata: { action: 'ghl_sync', status: 'failed', error: createResult.error, interest_group: interestGroup },
        });
        return { contactId: null, isTestMode, error: createResult.error };
      }

      contactId = createResult.contactId || null;
      isNewContact = !!contactId;
    }

    if (contactId) {
      /**
       * Where this person came from, as tags on the contact.
       *
       * Measured 2026-10-23: we held `utm_source` and `utm_campaign` for 117 of 121 leads from
       * the first paid campaign and pushed none of it, so in GHL an ad lead looked exactly like
       * a referral or a cold import. Applied HERE, once, rather than threaded through the four
       * branches above, so a contact that was created, matched by email or matched by phone all
       * end up labelled the same way.
       *
       * Best effort per tag: a tag that will not apply must not cost the person their sync,
       * which is already linked by this point.
       */
      // Classification tags land here only when the contact already existed; a
      // contact we just created carries them on its create payload. The rule and
      // the reason it matters live in `tagsNeedingTheirOwnRequest`, where they can
      // be tested without standing up routing, settings and two contact lookups.
      for (const tag of tagsNeedingTheirOwnRequest(provenanceTagsFor(lead), createTags, isNewContact)) {
        // eslint-disable-next-line no-await-in-loop -- GHL v1 has no bulk tag endpoint
        await addContactTag(contactId, tag, apiKey).catch((e: unknown) =>
          console.error('[GHL] tag not applied', {
            error_class: e instanceof Error ? e.constructor.name : 'Unknown',
            lead_id: lead.id, tag,
          }));
      }

      // Only add note for newly created contacts — don't cross-contaminate existing ones
      if (isNewContact) {
        await addContactNote(
          contactId,
          `${notePrefix}📋 Lead Synced from Colaberry Accelerator\n` +
          `👤 ${lead.name} | ${lead.company || 'N/A'}\n` +
          `📧 ${effectiveEmail}\n` +
          `🏷️ Interest Group: ${interestGroup || 'N/A'}\n` +
          `📊 Lead Score: ${lead.lead_score || 0} | Stage: ${lead.pipeline_stage || 'new_lead'}`,
          apiKey
        );
      }

      await logActivity({
        lead_id: lead.id,
        type: 'system',
        subject: isNewContact
          ? (isTestMode ? 'GHL Test Sync' : 'GHL Contact Created')
          : 'GHL Linked to Existing Contact',
        metadata: {
          action: 'ghl_sync',
          status: 'success',
          ghl_contact_id: contactId,
          interest_group: interestGroup,
          email: effectiveEmail,
          test_mode: isTestMode,
          is_new_contact: isNewContact,
        },
      });

      console.log(`[GHL] Lead ${lead.id} ${isNewContact ? 'created' : 'linked'} as contact ${contactId} (group: ${interestGroup || 'none'}${isTestMode ? ', TEST MODE' : ''})`);
    }

    return { contactId, isTestMode };
  } catch (error: any) {
    console.error(`[GHL] syncLeadToGhl failed for lead ${lead.id}:`, error.message);
    await logActivity({
      lead_id: lead.id,
      type: 'system',
      subject: 'GHL Sync Failed',
      metadata: { action: 'ghl_sync', status: 'failed', error: error.message },
    }).catch(() => {}); // don't let logging failure mask the real error
    return { contactId: null, isTestMode, error: error.message };
  }
}

/* ------------------------------------------------------------------ */
/*  Bulk sync: all leads in a campaign                                 */
/* ------------------------------------------------------------------ */

export async function bulkSyncCampaignLeads(
  campaignId: string,
  interestGroup: string,
  leads: InstanceType<typeof Lead>[],
  force = false
): Promise<{ synced: number; failed: number; results: Array<{ leadId: number; contactId: string | null; error?: string }> }> {
  const results: Array<{ leadId: number; contactId: string | null; error?: string }> = [];
  let synced = 0;
  let failed = 0;

  for (const lead of leads) {
    try {
      const syncResult = await syncLeadToGhl(lead, interestGroup, force);
      // Only persist ghl_contact_id when NOT in test mode
      if (syncResult.contactId && !syncResult.isTestMode && !lead.ghl_contact_id) {
        await lead.update({ ghl_contact_id: syncResult.contactId });
      }
      results.push({ leadId: lead.id, contactId: syncResult.contactId, error: syncResult.error });
      if (syncResult.contactId) synced++;
      else failed++;
    } catch (error: any) {
      results.push({ leadId: lead.id, contactId: null, error: error.message });
      failed++;
    }
  }

  console.log(`[GHL] Bulk sync for campaign ${campaignId}: ${synced} synced, ${failed} failed`);
  return { synced, failed, results };
}

/* ------------------------------------------------------------------ */
/*  Fire-and-forget: sync newly created lead to GHL                    */
/* ------------------------------------------------------------------ */

export async function syncNewLeadToGhl(
  lead: InstanceType<typeof Lead>,
  /**
   * Classification tags for this contact, for callers that know something about
   * the person the lead row does not say.
   *
   * Optional, and absent for seven of the nine call sites. The Explorer sign-up
   * doors pass `EXPLORER_SIGNUP_TAGS`; an Apollo import, a CSV import or an
   * admin-created lead pass nothing and behave exactly as before.
   *
   * It is a parameter rather than something derived from `lead.source` on
   * purpose. Both sign-up doors use `Lead.findOrCreate` with `source` inside
   * `defaults`, so a person who already existed as an `apollo` or `ccpp_winback`
   * lead keeps that old source when they sign up for the free class. Deriving
   * from `source` would therefore miss precisely the returning people this tag
   * most needs to protect.
   */
  createTags?: readonly string[]
): Promise<void> {
  try {
    const enabled = await getSetting('ghl_enabled');
    if (!enabled) return;

    const result = await syncLeadToGhl(lead, undefined, false, false, createTags);
    if (result.contactId && !result.isTestMode && !lead.ghl_contact_id) {
      await lead.update({ ghl_contact_id: result.contactId });
    }
  } catch (err: any) {
    console.error(`[GHL] syncNewLeadToGhl failed for lead ${lead.id}: ${err.message}`);
  }
}
