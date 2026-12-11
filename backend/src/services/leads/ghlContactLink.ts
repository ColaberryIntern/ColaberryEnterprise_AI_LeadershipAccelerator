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
 * token and resolved by `ghl/ghlCredentials.ts`.
 *
 * A brand with no location on file produces NO link rather than a guessed one, which is the
 * same withhold-rather-than-misdirect rule the routing layer itself follows.
 *
 * The token is never read here, never logged and never returned.
 *
 * ──────────────────────────────────────────────────────────────────────────────────────────
 * A LINK NEEDS A LOCATION, NOT A TOKEN (2026-12-10, commit 35d05410a, session CC-20261210-lkpa).
 *
 * Kept from that commit, because it is the record of a live incident and must not be lost to a
 * later refactor. The first v2 cut withheld the link for any account without a v2 token on file.
 * Production had none, so from the 2026-12-09 run every `ghl_url` on the Explorer ranking feed
 * was null, and Cora - which matches feed rows to GHL contacts through that link - dropped all
 * 47 people off Rose's call list. A link is read-only: it moves nothing and writes nothing, so
 * it does not need the write credential. When routing names an account but that account has no
 * token yet, the link uses the same location the credential WOULD carry (the explicit v2
 * location setting, else the legacy v1 key's own claim). That is the sub-account the contact was
 * created in under v1, so the link is right, and the day a token is provisioned the link is
 * computed from the identical location.
 *
 * What still withholds: routing that cannot be read, because then we do not know WHICH account,
 * and an account with no establishable location. Those are "we cannot say", and a guess there is
 * the dead end described above.
 *
 * ──────────────────────────────────────────────────────────────────────────────────────────
 * WHERE SOMEONE IS BEATS WHERE THEY WOULD GO (2026-12-10, this change).
 *
 * The fix above restored the link but resolves it from the CURRENT ROUTE, and routing policy
 * moves while a contact does not. When the `alumni` source group was repointed to School of Data
 * Analytics on 2026-12-08, the 5,481 contacts already written stayed in Agent Cory AI. Measured
 * on the Explorer feed the same day: 90 rows are alumni-source with a contact id, so 90 links
 * opened School and found an empty record - which reads as "never synced", the one question the
 * link exists to answer.
 *
 * `leads.ghl_account_key` now records the sub-account a contact was written to, as a fact at
 * write time, and it wins over the map. Where it is null the route is still the best guess
 * available, which is exactly the behaviour above.
 *
 * ONE DECISION TABLE. Both functions here delegate to `ghlContactLinkBatch.ts`, which holds the
 * precedence (recorded account, then brand, then source group, then default) in a single place,
 * so the single-lead and list answers cannot drift apart. They are kept as the named,
 * addressable contract for callers that have one person in hand; a list should call the batch
 * form directly, because resolving per row was costing a settings query per row - which the
 * 107-row ranking feed paid 107 times.
 */
import { ghlContactUrlForOneLead } from './ghlContactLinkBatch';

/**
 * The location a LEGACY v1 API key is scoped to.
 *
 * Re-exported from `ghl/ghlCredentials.ts`, where it now lives because the credential layer is
 * what needs it: it is the fallback that lets an already-provisioned account be used under v2
 * without a human retyping a location we already hold. Kept exported here so the contract stays
 * addressable from the module it was first written in.
 */
export { locationIdFromApiKey } from '../ghl/ghlCredentials';

/**
 * The URL for this person's contact, resolved from their SOURCE alone, or null when we cannot say.
 *
 * Null for: no contact id (never synced), a malformed one, routing that cannot be read, or an
 * account whose location cannot be established. Every one of those is "we do not know where this
 * person is in the CRM", and the UI is expected to say nothing rather than offer a link that goes
 * nowhere. An account with no v2 token still gets a link, from its location.
 *
 * Prefer `ghlContactUrlForLead` wherever the lead row is to hand: a source string cannot consult
 * the recorded account or the lead's brand, so it can disagree with where the contact actually is.
 */
export async function ghlContactUrl(
  source: string | null | undefined,
  contactId: string | null | undefined,
): Promise<string | null> {
  // id 0 is deliberate and not a placeholder bug. A source string names no row, so there is no
  // brand to look up: `brandsForLeads` drops every non-positive id before it queries, so id 0
  // can never match a brand and the answer comes from the source group alone, which is exactly
  // the source-only semantics this function promises.
  return ghlContactUrlForOneLead({ id: 0, source, ghl_contact_id: contactId });
}

/**
 * The URL for a person's contact, resolved the way the record actually stands: the sub-account
 * recorded on the lead first, then brand, then source group.
 *
 * Prefer this over `ghlContactUrl` wherever the lead row is to hand. The source-only version can
 * disagree with where the contact was actually written for any lead whose brand overrides its
 * source group, or whose route changed after the contact was created, and a link that disagrees
 * with reality is the exact dead end this module exists to prevent.
 */
export async function ghlContactUrlForLead(
  lead: { id: number; source?: string | null; ghl_contact_id?: string | null; ghl_account_key?: string | null },
): Promise<string | null> {
  return ghlContactUrlForOneLead(lead);
}
