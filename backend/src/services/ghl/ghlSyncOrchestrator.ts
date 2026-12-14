/**
 * The lead-to-GHL sync decision tree.
 *
 * Extracted from `ghlService.ts` during the API v2 migration, because that file was already
 * 642 lines - over this repo's 500-line ceiling - and the rule is that the next change to an
 * oversize file splits it rather than adding to it.
 *
 * Nothing about the DECISIONS changed in the move. The order of the branches, the withhold
 * rules, the tag timing and the test-mode handling are all as they were, and the comments
 * recording why each one exists are kept with the code they explain, because most of them were
 * bought with a production incident.
 *
 * WHAT DID CHANGE: the destination is resolved with `resolveGhlAccountForLead`, which consults
 * the lead's BRAND before its source group, and a credential is now a token plus a location
 * rather than one key string.
 */
import { getSetting, getTestOverrides } from '../settingsService';
import { resolveGhlAccountForLead } from '../leads/ghlAccountRouting';
import { provenanceTagsFor } from '../leads/ghlProvenanceTags';
import { tagsNeedingTheirOwnRequest } from '../leads/explorerSignupTag';
import { isSyntheticContactEmail } from '../leads/syntheticContacts';
import { logActivity } from '../activityService';
import Lead from '../../models/Lead';
import { redactForLogs } from '../../utils/piiRedaction';
import {
  findContactByEmail,
  findContactByPhone,
  createContact,
  updateContact,
  addContactTag,
  addContactNote,
  customFieldWrite,
} from './ghlContactsApi';
import type { GhlCredential } from './ghlCredentials';

export interface SyncResult {
  contactId: string | null;
  isTestMode: boolean;
  error?: string;
  /**
   * The sub-account `contactId` was written to.
   *
   * Recorded on the lead beside the contact id so a later contact LINK points where the person
   * actually is, rather than where today's routing map says they would go. Routing policy moves
   * and a contact does not: when the `alumni` group was repointed on 2026-12-08, the contacts
   * already written stayed where they were. Null whenever no contact was written.
   */
  accountKey?: string | null;
}

/** Set the interest group on an existing contact: the tag and the custom field together. */
async function applyInterestGroup(
  contactId: string,
  interestGroup: string,
  credential: GhlCredential
): Promise<void> {
  await addContactTag(contactId, interestGroup, credential);
  await updateContact(
    contactId,
    { customFields: [customFieldWrite('interestgroup', interestGroup)] },
    credential
  );
}

/**
 * Apply the tags a MATCHED contact needs its own request for.
 *
 * Best effort per tag: a tag that will not apply must not cost the person their sync, which is
 * already linked by the time this runs.
 */
async function applyTags(
  contactId: string,
  lead: InstanceType<typeof Lead>,
  createTags: readonly string[] | undefined,
  contactWasJustCreated: boolean,
  credential: GhlCredential
): Promise<void> {
  for (const tag of tagsNeedingTheirOwnRequest(provenanceTagsFor(lead), createTags, contactWasJustCreated)) {
    // eslint-disable-next-line no-await-in-loop -- GHL has no bulk tag endpoint
    await addContactTag(contactId, tag, credential).catch((e: unknown) =>
      console.error('[GHL] tag not applied', {
        error_class: e instanceof Error ? e.constructor.name : 'Unknown',
        lead_id: lead.id, tag,
      }));
  }
}

/** Record a withheld sync in the same shape an operator already reads in /admin/leads. */
async function logWithheld(
  lead: InstanceType<typeof Lead>,
  reason: string,
  metadata: Record<string, unknown>
): Promise<void> {
  console.warn(`[GHL] Lead ${lead.id} not synced: ${reason}`);
  await logActivity({
    lead_id: lead.id,
    type: 'system',
    subject: 'GHL Sync Withheld',
    metadata: { action: 'ghl_sync', status: 'withheld', source: lead.source || null, ...metadata },
  }).catch(() => {});
}

export async function syncLeadToGhl(
  lead: InstanceType<typeof Lead>,
  interestGroup?: string,
  force = false,
  bypassEnabledCheck = false,
  /**
   * Classification tags for this sync. On a contact we CREATE they ride the create payload (no
   * gap); on a contact we MATCHED they are applied with the provenance tags below, because a
   * returning person's contact already exists and there is no create call to attach them to.
   */
  createTags?: readonly string[]
): Promise<SyncResult> {
  const enabled = await getSetting('ghl_enabled');
  if (!enabled && !bypassEnabledCheck) return { contactId: null, isTestMode: false };

  /**
   * A test fixture is not a person, and must never reach a customer-facing CRM.
   *
   * The e2e suite creates real `free_signup` leads in PRODUCTION. On 2026-10-23 the backfill
   * put one into the live school account before anybody noticed, and it had to be deleted by
   * hand. The live path had the same hole: from the moment the sync fires on arrival, every e2e
   * run would create a contact the admissions team might try to call.
   *
   * Checked BEFORE routing, because this is true regardless of which account the lead would
   * have gone to, and withheld in the same shape as every other refusal so it shows up in the
   * same activity log an operator already reads.
   */
  if (isSyntheticContactEmail(lead.email)) {
    const reason = 'synthetic test address, not a real person';
    await logWithheld(lead, reason, { reason: 'synthetic_email' });
    return { contactId: null, isTestMode: false, error: reason };
  }

  /**
   * Which sub-account this lead belongs in, brand first.
   *
   * A lead routed to an account that is not provisioned is withheld rather than falling back to
   * the default, because the default is Agent Cory AI and writing there would put the lead in
   * the wrong CRM in front of an outbound dialer. See leads/ghlAccountRouting.ts.
   */
  const route = await resolveGhlAccountForLead({ id: lead.id, source: lead.source });
  if (route.status !== 'ready') {
    const reason =
      route.status === 'unconfigured'
        ? `routed to "${route.accountKey}" but ${route.settingKey} is not set`
        : route.status === 'routes_unreadable'
          // T214: a corrupt route map used to fall back to the default account - the dialer
          // CRM - on no evidence. It now withholds, and says why.
          ? `${route.settingKey} is set but unreadable, so the destination is unknown`
          : route.status === 'brand_unreadable'
            // A failed brand read is not an absent brand. Treating it as one would hand the
            // lead to the source-group fallback, which for a training lead is the dialer.
            ? 'the lead\'s brand could not be read, so the destination is unknown'
            : 'no GHL credential configured';
    await logWithheld(lead, reason, {
      reason: route.status,
      account: route.status === 'unconfigured' ? route.accountKey : null,
    });
    return { contactId: null, isTestMode: false, error: reason };
  }
  const credential = route.account;

  const testOverrides = await getTestOverrides();
  const isTestMode = !!(testOverrides.enabled);
  const effectiveEmail = isTestMode && testOverrides.email ? testOverrides.email : lead.email;
  const notePrefix = isTestMode ? '[TEST MODE] ' : '';

  try {
    // Force resync: clear old contact ID first
    if (force && lead.ghl_contact_id) {
      await lead.update({ ghl_contact_id: null });
    }

    // If lead already has a real GHL contact, update interest group if provided
    if (lead.ghl_contact_id && !isTestMode && !force) {
      if (interestGroup) {
        await applyInterestGroup(lead.ghl_contact_id, interestGroup, credential);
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
       * Backfill provenance AND classification onto a contact linked BEFORE tagging existed.
       *
       * This path returns early for anyone already synced, so without this a contact created in
       * the window between the sync fix and the tagging would stay unlabelled for ever - and
       * re-running the sync, the obvious remedy, would do nothing. Tags are idempotent in GHL,
       * so a contact that already carries them is unchanged.
       *
       * `tagsNeedingTheirOwnRequest` with `contactWasJustCreated: false`, because a lead that
       * already carries a `ghl_contact_id` is by definition a MATCHED contact and never saw a
       * create payload. That helper was written for exactly this case - its own docblock says
       * the matched case "is the one that matters" - but it was only reachable from the bottom
       * of this function, which this branch returns before. So an Explorer sign-up whose lead
       * was already linked got provenance tags and never got `ai-explorer`, silently, and the
       * helper's tests all passed because they call it directly rather than through here.
       *
       * Measured 2026-11-27: 958 of 1,276 Explorer leads already carry a `ghl_contact_id`, so
       * this branch is the common case rather than the edge. Kes saw the result from the GHL
       * side: of 39 contacts created through our sign-up path since 2026-11-23, only 12 carried
       * the tag.
       */
      await applyTags(lead.ghl_contact_id, lead, createTags, false, credential);

      return { contactId: lead.ghl_contact_id, isTestMode, accountKey: credential.accountKey };
    }

    // Search by email, then fallback to phone
    let contactId: string | null = null;
    let isNewContact = false;
    const existing = await findContactByEmail(effectiveEmail, credential);
    if (existing) {
      contactId = existing.id;
      if (interestGroup) await applyInterestGroup(contactId, interestGroup, credential);
    }

    // Phone-based dedup fallback - prevent duplicates when email differs but phone matches
    if (!contactId && lead.phone) {
      const phoneMatch = await findContactByPhone(lead.phone, credential);
      if (phoneMatch) {
        contactId = phoneMatch.id;
        console.log(`[GHL] Found existing contact by phone ${redactForLogs(lead.phone)}: ${contactId} (email: ${redactForLogs(phoneMatch.email ?? '')})`);
        if (interestGroup) await applyInterestGroup(contactId, interestGroup, credential);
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
        credential,
        interestGroup,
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
       * Classification tags land here only when the contact already existed; a contact we just
       * created carries them on its create payload. The rule and the reason it matters live in
       * `tagsNeedingTheirOwnRequest`, where they can be tested without standing up routing,
       * settings and two contact lookups.
       */
      await applyTags(contactId, lead, createTags, isNewContact, credential);

      // Only add note for newly created contacts - don't cross-contaminate existing ones
      if (isNewContact) {
        await addContactNote(
          contactId,
          `${notePrefix}Lead Synced from Colaberry Accelerator\n` +
          `${lead.name} | ${lead.company || 'N/A'}\n` +
          `${effectiveEmail}\n` +
          `Interest Group: ${interestGroup || 'N/A'}\n` +
          `Lead Score: ${lead.lead_score || 0} | Stage: ${lead.pipeline_stage || 'new_lead'}`,
          credential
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
          routed_by: route.routedBy,
          account: credential.accountKey,
        },
      });

      console.log(`[GHL] Lead ${lead.id} ${isNewContact ? 'created' : 'linked'} as contact ${contactId} in "${credential.accountKey}" by ${route.routedBy} (group: ${interestGroup || 'none'}${isTestMode ? ', TEST MODE' : ''})`);
    }

    return { contactId, isTestMode, accountKey: credential.accountKey };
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
      // eslint-disable-next-line no-await-in-loop -- sequential by design: GHL's burst limit is
      // 100 requests per 10 seconds and one lead costs up to five requests.
      const syncResult = await syncLeadToGhl(lead, interestGroup, force);
      // Only persist ghl_contact_id when NOT in test mode
      if (syncResult.contactId && !syncResult.isTestMode && !lead.ghl_contact_id) {
        // eslint-disable-next-line no-await-in-loop
        await lead.update({
          ghl_contact_id: syncResult.contactId,
          ghl_account_key: syncResult.accountKey ?? null,
        });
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

export async function syncNewLeadToGhl(
  lead: InstanceType<typeof Lead>,
  /**
   * Classification tags for this contact, for callers that know something about the person the
   * lead row does not say.
   *
   * Optional, and absent for seven of the nine call sites. The Explorer sign-up doors pass
   * `EXPLORER_SIGNUP_TAGS`; an Apollo import, a CSV import or an admin-created lead pass nothing
   * and behave exactly as before.
   *
   * It is a parameter rather than something derived from `lead.source` on purpose. Both sign-up
   * doors use `Lead.findOrCreate` with `source` inside `defaults`, so a person who already
   * existed as an `apollo` or `ccpp_winback` lead keeps that old source when they sign up for
   * the free class. Deriving from `source` would therefore miss precisely the returning people
   * this tag most needs to protect.
   */
  createTags?: readonly string[]
): Promise<void> {
  try {
    const enabled = await getSetting('ghl_enabled');
    if (!enabled) return;

    const result = await syncLeadToGhl(lead, undefined, false, false, createTags);
    if (result.contactId && !result.isTestMode && !lead.ghl_contact_id) {
      await lead.update({
        ghl_contact_id: result.contactId,
        ghl_account_key: result.accountKey ?? null,
      });
    }
  } catch (err: any) {
    console.error(`[GHL] syncNewLeadToGhl failed for lead ${lead.id}: ${err.message}`);
  }
}
