/**
 * Write one composed journey card onto a GoHighLevel contact (T208).
 *
 * TWO WAYS THIS CAN FAIL SILENTLY, AND WHAT STOPS EACH:
 *
 * 1. WRONG SUB-ACCOUNT. A GHL credential is per sub-account. The field
 *    `ent_lead_journey_summary` exists ONLY in School of Data Analytics;
 *    verified 2026-11-27, where the default credential saw 25 custom fields and
 *    not that one. Writing with the default credential would return HTTP 200
 *    and store nothing. So the credential is always resolved per lead through
 *    the routing layer, and a lead whose route is unresolved is SKIPPED rather
 *    than written with a fallback.
 *
 * 2. MISSING FIELD. `ghl/ghlContactsApi.ts`'s own comment records that writing
 *    to a GHL custom field that does not exist in the destination sub-account
 *    "fails quietly". HTTP 200 is therefore not evidence that a card was
 *    stored. `verifyWriteLanded` reads one contact back, and the runner uses it
 *    as a per-run canary: if the first write of a run did not persist, the run
 *    stops instead of reporting hundreds of silent no-ops.
 *
 * API v2: this module used to carry its own raw `fetch` against the retired v1
 * host, which made it a fourth independent GHL client. The read-back now goes
 * through the shared v2 transport, so there is one place a host, a version
 * header and a non-JSON error body are handled.
 */
import { updateContact } from '../../ghlService';
import { resolveGhlAccountForLead } from '../../leads/ghlAccountRouting';
import { ghlV2Fetch } from '../../ghl/ghlV2Transport';
import { customFieldWrite } from '../../ghl/ghlContactsApi';
import type { GhlCredential } from '../../ghl/ghlCredentials';
import { getSetting } from '../../settingsService';

/** No outbound call without a bound. The shared transport applies its own 15s timeout. */
export const WRITE_TIMEOUT_MS = 15000;

/** The field Kes created on 2026-11-25, replacing `ent_call_activity_summary`. */
export const DEFAULT_JOURNEY_FIELD = 'ent_lead_journey_summary';

/** GHL custom field keys are lowercase, digits and underscore. */
const FIELD_KEY = /^[a-z0-9_]{1,64}$/;

export type WriteOutcome =
  | { status: 'written' }
  | { status: 'skipped'; reason: 'no_route' | 'no_field' | 'nothing_to_write' }
  | { status: 'failed'; errorClass: string; detail: string };

/**
 * Which field to write for a sub-account.
 *
 * ABSENT means the field Kes named. PRESENT but not a plain field key means we
 * do not know where to write, so the answer is null and nothing is written —
 * the same fail-closed shape `parseSmsField` uses, and for the same reason:
 * writing to a guessed field stores text where nobody will look.
 */
export function parseJourneyField(raw: unknown): string | null {
  if (raw === null || raw === undefined || raw === '') return DEFAULT_JOURNEY_FIELD;
  if (typeof raw !== 'string') return null;
  const key = raw.trim().replace(/^contact\./, '');
  return FIELD_KEY.test(key) ? key : null;
}

export function journeyFieldSettingFor(accountKey: string): string {
  return `ghl_journey_field_${accountKey}`;
}

/**
 * Resolve the key and field for a lead source, or say why we cannot.
 *
 * `accountKey` is returned as well as used, because the caller has to know WHICH sub-account a
 * write is aimed at. The canary's whole job is to prove a field exists in the destination, and
 * a destination is an account plus a field; a caller that can see only the field cannot tell
 * two sub-accounts apart and will happily verify one while writing blind to the other.
 */
export async function resolveWriteTarget(
  lead: { id: number; source: string | null },
): Promise<{ credential: GhlCredential; field: string; accountKey: string } | { skip: 'no_route' | 'no_field' }> {
  // The full route resolution rather than a credential-only wrapper: that discards the account
  // NAME, and the field setting is per sub-account. Taking both from one resolution is what
  // stops the credential and the field drifting to different sub-accounts, which would write a
  // real card into the wrong CRM.
  //
  // Brand-first, matching the sync, so the card lands in the same sub-account the contact was
  // created in.
  const route = await resolveGhlAccountForLead({ id: lead.id, source: lead.source });
  if (route.status !== 'ready') return { skip: 'no_route' };

  const field = parseJourneyField(
    await getSetting(journeyFieldSettingFor(route.account.accountKey)),
  );
  if (!field) return { skip: 'no_field' };
  return { credential: route.account, field, accountKey: route.account.accountKey };
}

/**
 * Read one contact back and report whether the field holds exactly `expected`.
 *
 * Used as a canary ONCE PER SUB-ACCOUNT, not per write: an exact-match read on
 * every lead would double the API calls for a daily pass over ~950 contacts.
 *
 * This comment used to say "a property of the run, not of one lead", and that
 * was wrong in a way worth recording. A missing field is a property of the
 * SUB-ACCOUNT. One run writes to as many sub-accounts as the route map names,
 * so a single verification per run proves the field exists in whichever account
 * the first lead happened to belong to and says nothing about the others. The
 * caller keys the canary on the account and field together for that reason.
 */
export async function verifyWriteLanded(
  contactId: string,
  field: string,
  expected: string,
  credential: GhlCredential,
): Promise<boolean> {
  const result = await ghlV2Fetch<{ contact?: { customFields?: Array<{ id?: string; key?: string; value?: unknown }> } }>(
    `/contacts/${encodeURIComponent(contactId)}`,
    'GET',
    credential,
  );
  // A failed verification is not a failed write, but it is not proof either, so the caller
  // treats false as "do not trust this run".
  if (!result.success) return false;
  // v2 reads custom fields back as `customFields: [{ id, value }]`. v1 called the same thing
  // `customField`, and the WRITE side calls the value `fieldValue`. Three spellings for one
  // concept, so this reads the v2 one explicitly rather than probing for whichever is present.
  const fields = result.data?.contact?.customFields ?? [];
  return fields.some((f) => String(f.value ?? '') === expected);
}

/**
 * Write the card. Returns a typed outcome rather than throwing, so one bad
 * contact cannot end a pass over the whole pool.
 */
export async function writeJourneySummary(
  contactId: string,
  lead: { id: number; source: string | null },
  text: string | null,
): Promise<WriteOutcome> {
  if (!text) return { status: 'skipped', reason: 'nothing_to_write' };

  const target = await resolveWriteTarget(lead);
  if ('skip' in target) return { status: 'skipped', reason: target.skip };

  try {
    const result = await updateContact(
      contactId,
      { customFields: [customFieldWrite(target.field, text)] },
      target.credential,
    );
    if (!result.success) {
      return {
        status: 'failed',
        errorClass: 'UpstreamRejected',
        // The error is the API's text, never the key and never the card body.
        detail: String(result.error ?? 'unknown').slice(0, 200),
      };
    }
    return { status: 'written' };
  } catch (e) {
    const err = e as Error;
    return {
      status: 'failed',
      errorClass: err.name || 'Error',
      detail: (err.message || '').slice(0, 200),
    };
  }
}
