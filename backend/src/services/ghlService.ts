/**
 * The GoHighLevel facade the rest of the backend calls.
 *
 * WHY THIS FILE IS A FACADE NOW. It was a 642-line module holding the transport, every
 * endpoint, and the sync orchestrator at once - already over this repo's 500-line ceiling
 * before the v2 migration needed to touch it. The pieces now live where they can be read and
 * tested on their own:
 *
 *   ghl/ghlV2Transport.ts      the host, the version header, body reading, error classes
 *   ghl/ghlContactsApi.ts      every v2 path, parameter name and response envelope
 *   ghl/ghlCredentials.ts      the token-and-location pair a v2 call needs
 *   ghl/brandForLead.ts        which brand a lead belongs to
 *   ghl/ghlSyncOrchestrator.ts the lead sync decision tree
 *   leads/ghlAccountRouting.ts which sub-account a lead may be written into
 *
 * WHAT THIS FILE IS FOR. Roughly forty call sites import these names, and almost all of them
 * pass no credential at all because under v1 the client fell back to the one global key. That
 * convenience is preserved here: a caller that supplies no credential gets the DEFAULT
 * account's, resolved the same way the v1 client resolved its global key. So the v2 migration
 * changes no signature those callers use.
 *
 * A caller that DOES target a specific sub-account now passes a `GhlCredential` rather than a
 * key string, because a v2 credential is a token and a location, not one value. Those callers
 * are few and all of them are in this repo.
 */
import {
  DEFAULT_ACCOUNT,
  resolveGhlCredential,
  type GhlCredential,
} from './ghl/ghlCredentials';
import * as contacts from './ghl/ghlContactsApi';
import type { GhlContact, GhlResult } from './ghl/ghlContactsApi';

export type { GhlCredential, GhlContact, GhlResult };
export { DEFAULT_ACCOUNT };
export type { SyncResult } from './ghl/ghlSyncOrchestrator';
export {
  syncLeadToGhl,
  bulkSyncCampaignLeads,
  syncNewLeadToGhl,
} from './ghl/ghlSyncOrchestrator';

/**
 * The credential to use when a caller named none: the default sub-account's.
 *
 * Returns null rather than throwing when the default account is not provisioned, because every
 * function below already reports failure by return value and a thrown error here would change
 * the contract of forty call sites.
 */
async function defaultCredential(): Promise<GhlCredential | null> {
  const outcome = await resolveGhlCredential(DEFAULT_ACCOUNT);
  if (outcome.status === 'ready') return outcome.credential;
  console.warn(
    `[GHL] No usable default credential (${outcome.status}; set ${outcome.settingKey})`
  );
  return null;
}

async function withCredential<T>(
  supplied: GhlCredential | undefined,
  fallback: T,
  run: (credential: GhlCredential) => Promise<T>
): Promise<T> {
  const credential = supplied ?? (await defaultCredential());
  if (!credential) return fallback;
  return run(credential);
}

/* ------------------------------------------------------------------ */
/*  Contact lookup                                                     */
/* ------------------------------------------------------------------ */

export function findContactByEmail(
  email: string,
  credential?: GhlCredential
): Promise<GhlContact | null> {
  return withCredential(credential, null, (c) => contacts.findContactByEmail(email, c));
}

export function findContactByPhone(
  phone: string,
  credential?: GhlCredential
): Promise<GhlContact | null> {
  return withCredential(credential, null, (c) => contacts.findContactByPhone(phone, c));
}

/* ------------------------------------------------------------------ */
/*  Contact write                                                      */
/* ------------------------------------------------------------------ */

export function createContact(
  lead: { name: string; email: string; phone?: string; company?: string; title?: string },
  interestGroup?: string,
  credential?: GhlCredential,
  createTags?: readonly string[]
): Promise<{ success: boolean; contactId?: string; error?: string }> {
  return withCredential(
    credential,
    { success: false as const, error: 'GHL credential not configured' },
    (c) => contacts.createContact(lead, c, interestGroup, createTags)
  );
}

export function updateContact(
  contactId: string,
  fields: Record<string, unknown>,
  credential?: GhlCredential
): Promise<GhlResult> {
  return withCredential(
    credential,
    { success: false, error: 'GHL credential not configured' },
    (c) => contacts.updateContact(contactId, fields, c)
  );
}

export async function addContactTag(
  contactId: string,
  tag: string,
  credential?: GhlCredential
): Promise<void> {
  await withCredential(credential, undefined, (c) => contacts.addContactTag(contactId, tag, c));
}

export async function addContactNote(
  contactId: string,
  note: string,
  credential?: GhlCredential
): Promise<void> {
  await withCredential(credential, undefined, (c) => contacts.addContactNote(contactId, note, c));
}

/* ------------------------------------------------------------------ */
/*  SMS via custom field (triggers a GHL workflow)                     */
/* ------------------------------------------------------------------ */

/**
 * Write the message into the custom field this sub-account's send-SMS workflow watches.
 *
 * Nothing here sends a text directly. The write is the trigger, which is why the FIELD matters
 * as much as the account: writing a field no workflow watches stores the text on the contact,
 * sends nothing, and still looks like a successful write. See `ghlSmsTargetForSource`.
 *
 * `smsField` keeps its default so the many callers that only ever text default-account contacts
 * are unchanged by the v2 migration.
 */
export function sendSmsViaGhl(
  contactId: string,
  message: string,
  credential?: GhlCredential,
  smsField: string = 'cory_sms_composed'
): Promise<GhlResult> {
  return withCredential(
    credential,
    { success: false, error: 'GHL credential not configured' },
    async (c) => {
      const result = await contacts.updateContactCustomField(contactId, smsField, message, c);
      if (result.success) {
        console.log(`[GHL] SMS field ${smsField} updated for contact ${contactId} - triggers GHL workflow`);
      } else {
        console.error(`[GHL] Failed to update ${smsField} for contact ${contactId}: ${result.error}`);
      }
      return result;
    }
  );
}
