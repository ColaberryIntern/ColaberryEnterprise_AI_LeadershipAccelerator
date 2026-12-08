import { resolveGhlAccountForSource, resolveGhlAccountForLead } from './ghlAccountRouting';

/**
 * A deep link to a person's contact record in the right GoHighLevel sub-account.
 *
 * WHY THIS IS NOT A TEMPLATE STRING IN THE UI. A GHL contact URL needs the LOCATION as well as
 * the contact id, and which location a person lives in depends on which brand they belong to:
 * Colaberry Training routes to the school sub-account, the B2B brands to Agent Cory AI. A
 * hardcoded location would send an operator to the wrong account's URL, where the contact does
 * not exist and GHL answers with an empty record rather than an error - a dead end that looks
 * like missing data rather than a wrong link.
 *
 * WHERE THE LOCATION COMES FROM, AND WHAT CHANGED AT v2. Under v1 the location was decoded out
 * of the API key, which was a JWT naming the sub-account it was scoped to. A v2 Private
 * Integration Token is not a JWT and declares nothing, so the location is now stored beside the
 * token and resolved by `ghl/ghlCredentials.ts`. The important property is unchanged and in fact
 * stronger: the link and the WRITE now read the same `locationId` off the same credential, so a
 * link cannot point somewhere the sync would not have written.
 *
 * A brand with no credential on file produces NO link rather than a guessed one, which is the
 * same withhold-rather-than-misdirect rule the routing layer itself follows.
 *
 * The token is never logged and never returned - only the location id stored alongside it.
 */

const GHL_APP_BASE = 'https://app.gohighlevel.com/v2/location';

/**
 * The location a LEGACY v1 API key is scoped to.
 *
 * Re-exported from `ghl/ghlCredentials.ts`, where it now lives because the credential layer is
 * what needs it: it is the fallback that lets an already-provisioned account be used under v2
 * without a human retyping a location we already hold. Kept exported here so the contract stays
 * addressable from the module it was first written in.
 */
export { locationIdFromApiKey } from '../ghl/ghlCredentials';

/** A GHL contact id, as stored on `leads.ghl_contact_id`. */
const CONTACT_ID = /^[A-Za-z0-9_-]{8,64}$/;

function urlFor(location: string, contactId: string): string {
  return `${GHL_APP_BASE}/${location}/contacts/detail/${contactId}`;
}

/**
 * The URL for this person's contact, or null when we cannot say.
 *
 * Null for: no contact id (never synced), a source whose account has no credential on file, or
 * an account whose location cannot be established. Every one of those is "we do not know where
 * this person is in the CRM", and the UI is expected to say nothing rather than offer a link
 * that goes nowhere.
 */
export async function ghlContactUrl(
  source: string | null | undefined,
  contactId: string | null | undefined,
): Promise<string | null> {
  if (!contactId || !CONTACT_ID.test(contactId)) return null;

  const route = await resolveGhlAccountForSource(source);
  if (route.status !== 'ready') return null;

  return urlFor(route.account.locationId, contactId);
}

/**
 * The URL for a person's contact, resolved the way the SYNC resolves it: brand first.
 *
 * Prefer this over `ghlContactUrl` wherever the lead id is to hand. The source-only version can
 * disagree with where the contact was actually written for any lead whose brand overrides its
 * source group, and a link that disagrees with the write is the exact dead end this module
 * exists to prevent.
 */
export async function ghlContactUrlForLead(
  lead: { id: number; source?: string | null; ghl_contact_id?: string | null },
): Promise<string | null> {
  const contactId = lead.ghl_contact_id;
  if (!contactId || !CONTACT_ID.test(contactId)) return null;

  const route = await resolveGhlAccountForLead({ id: lead.id, source: lead.source });
  if (route.status !== 'ready') return null;

  return urlFor(route.account.locationId, contactId);
}
