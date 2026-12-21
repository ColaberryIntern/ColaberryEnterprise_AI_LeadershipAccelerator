/**
 * Contacts, tags, notes and custom fields on GoHighLevel API v2.
 *
 * This is the translation layer. `ghlV2Transport.ts` owns the host, the version header and the
 * body reading; this module owns every path, parameter name and response envelope, because v2
 * is not internally consistent about any of them and a single wrong key is a silent failure.
 *
 * WHAT ACTUALLY CHANGED FROM v1, and why each one matters:
 *
 * 1. LOOKUP IS A DIFFERENT ENDPOINT WITH DIFFERENT SEMANTICS.
 *    v1: `GET /contacts/?query=<anything>&limit=1`, a FUZZY search over a free-text query.
 *    v2: `GET /contacts/lookup?locationId=&email=` or `&phone=`, documented as EXACT, and it
 *    rejects a request carrying both or neither with a 400.
 *    The v1 client verified the match itself because the search was fuzzy. That verification
 *    is KEPT here even though v2 claims to be exact: it costs one string compare, and it is
 *    the control that catches the endpoint not behaving as documented. Removing a check
 *    because a vendor's documentation says it is unnecessary is how a fuzzy match becomes a
 *    contact merged into the wrong person.
 *
 * 2. `locationId` IS NOW THE CALLER'S JOB, AND ITS PLACEMENT VARIES BY ENDPOINT.
 *    Query string on lookup. JSON body on create. NOT in the body on update, whose schema
 *    does not list it, so it is omitted there rather than sent and hoped for.
 *
 * 3. CUSTOM FIELDS CHANGED SHAPE IN BOTH DIRECTIONS.
 *    v1 wrote an object keyed by field key: `customField: { interestgroup: 'x' }`.
 *    v2 writes an array: `customFields: [{ key: 'interestgroup', fieldValue: 'x' }]`.
 *    v2 READS them back as `[{ id, value }]`, so the write key is `fieldValue` and the read
 *    key is `value`. They are not the same word and nothing warns you.
 *    See `customFieldWrite` for the one place this shape is built.
 *
 * 4. PHONE NUMBERS ARE E.164 OR GUESSWORK.
 *    v2 stores phones in E.164 and, for a number with no country code, infers the country
 *    from the contact, then the location, then falls back to US. We hold plenty of
 *    `(214) 555-1234`, so lookups normalize explicitly rather than letting GHL guess.
 *
 * 5. CREATE IS NOT IDEMPOTENT AND v2 SUPPORTS NO IDEMPOTENCY KEY.
 *    The documented mitigation is to look up first, which is exactly what the orchestrator in
 *    `ghlService.ts` already did under v1, so that flow is preserved rather than replaced with
 *    `POST /contacts/upsert`. Upsert would be atomic, but it REPLACES all tags when a `tags`
 *    array is sent and its dedupe depends on a per-location "Allow Duplicate Contact" setting
 *    we cannot read. Swapping to it is a behaviour change, not a port, so it is out of scope.
 *
 * Every function returns rather than throws, matching the v1 client, so one bad contact cannot
 * end a pass over a pool of thousands.
 */
import { ghlV2Fetch, type GhlV2Result } from './ghlV2Transport';
import type { GhlCredential } from './ghlCredentials';

export interface GhlContact {
  id: string;
  email?: string;
  phone?: string;
  firstName?: string;
  lastName?: string;
  companyName?: string;
  tags?: string[];
  /**
   * Secondary addresses on the contact. The v2 lookup returns them as `[{ email }]`; a bare
   * string is tolerated too, because the reference does not pin the shape and a wrong guess
   * here would silently reintroduce the duplicate-create failure `emailMatches` exists to stop.
   */
  additionalEmails?: Array<{ email?: string } | string>;
  /** v2 READ shape. Note `value`, not `fieldValue`. */
  customFields?: Array<{ id?: string; key?: string; value?: unknown }>;
}

export type GhlResult<T = any> = GhlV2Result<T>;

/* ------------------------------------------------------------------ */
/*  Shared shape builders                                             */
/* ------------------------------------------------------------------ */

/**
 * One custom-field write entry, in the only place this shape is constructed.
 *
 * KNOWN UNVERIFIED, and deliberately recorded rather than smoothed over: GHL custom fields
 * have both a bare key (`cory_sms_composed`) and a prefixed form (`contact.cory_sms_composed`),
 * and the v2 reference does not say which `key` expects. The bare key is used because that is
 * the value v1 accepted and the value our settings store, so this preserves the behaviour we
 * have evidence for. If a write lands on the contact but no workflow fires, this is the first
 * thing to change, and it is a one-line change in one function for that reason.
 */
export function customFieldWrite(key: string, value: string): { key: string; fieldValue: string } {
  return { key, fieldValue: value };
}

/**
 * A phone number as E.164, or null when we cannot make one honestly.
 *
 * Ten digits are treated as US and given a `+1`. Eleven beginning with 1 is US with the
 * country code already present. Anything else with 11 to 15 digits is passed through with a
 * `+`, because it is already an international number and guessing at it would be worse. Fewer
 * than ten digits is not a dialable number and returns null rather than a padded guess.
 */
export function toE164(phone: string | null | undefined): string | null {
  if (!phone) return null;
  const raw = String(phone).trim();
  if (raw.startsWith('+')) {
    const kept = '+' + raw.slice(1).replace(/\D/g, '');
    return kept.length >= 9 && kept.length <= 16 ? kept : null;
  }
  const digits = raw.replace(/\D/g, '');
  if (digits.length === 10) return `+1${digits}`;
  if (digits.length === 11 && digits.startsWith('1')) return `+${digits}`;
  if (digits.length >= 11 && digits.length <= 15) return `+${digits}`;
  return null;
}

/** The last ten digits, for comparing two numbers written in different styles. */
function lastTen(phone: string | null | undefined): string {
  return String(phone ?? '').replace(/\D/g, '').slice(-10);
}

/* ------------------------------------------------------------------ */
/*  Lookup                                                            */
/* ------------------------------------------------------------------ */

function firstContact(result: GhlV2Result<{ contacts?: GhlContact[] }>): GhlContact[] {
  if (!result.success) return [];
  const list = result.data?.contacts;
  return Array.isArray(list) ? list : [];
}

/** Every address a contact answers to: the primary first, then its secondary addresses. */
function contactEmails(c: GhlContact): string[] {
  const extra = (c.additionalEmails ?? []).map((e) => (typeof e === 'string' ? e : e?.email ?? ''));
  return [c.email ?? '', ...extra].map((e) => e.trim().toLowerCase()).filter(Boolean);
}

/**
 * Does this contact answer to `email`, as its primary OR one of its secondary addresses?
 *
 * WHY SECONDARY ADDRESSES COUNT. GHL's own duplicate rule includes them: a create whose email is
 * already some contact's secondary address is refused with a 400. Matching on the primary alone
 * therefore turned "this person is already in GHL" into a create that can never succeed, on every
 * retry, and the lead stayed unlinked (no call list, no `ai-explorer` guard). Measured on lead
 * 12398, 2026-12-21: lookup returned the contact, the primary-only compare discarded it, the
 * create was refused.
 *
 * Still an EXACT compare (trimmed, case-insensitive), so the note-1 control against a fuzzy match
 * merging two people is kept; it is only widened to the addresses GHL itself treats as the same.
 */
export function emailMatches(c: GhlContact, email: string): boolean {
  const want = email.trim().toLowerCase();
  return contactEmails(c).includes(want);
}

/**
 * The contact with exactly this email, as its primary or a secondary address, or null.
 *
 * Exact match is re-verified locally; see note 1 in this module's header. A primary-address
 * match is preferred over a secondary one when the lookup returns several contacts.
 */
export async function findContactByEmail(
  email: string,
  credential: GhlCredential
): Promise<GhlContact | null> {
  if (!email || !email.includes('@')) return null;

  const result = await ghlV2Fetch<{ contacts?: GhlContact[] }>(
    `/contacts/lookup?locationId=${encodeURIComponent(credential.locationId)}` +
      `&email=${encodeURIComponent(email)}&limit=20`,
    'GET',
    credential
  );

  const want = email.trim().toLowerCase();
  const list = firstContact(result);
  const hit =
    list.find((c) => (c.email ?? '').trim().toLowerCase() === want) ??
    list.find((c) => emailMatches(c, email));
  if (!hit) {
    const candidates = firstContact(result);
    if (candidates.length) {
      console.warn(
        `[GHL] Lookup returned ${candidates.length} contact(s) for an email with no exact match; treating as not found`
      );
    }
    return null;
  }
  return hit;
}

/**
 * The contact with this phone number, or null.
 *
 * Compared on the last ten digits so `+12145551234` and `(214) 555-1234` are the same person,
 * which is the comparison the v1 client used and the reason it caught GHL's fuzzy matches.
 */
export async function findContactByPhone(
  phone: string,
  credential: GhlCredential
): Promise<GhlContact | null> {
  const e164 = toE164(phone);
  const want = lastTen(phone);
  if (!e164 || want.length < 10) return null;

  const result = await ghlV2Fetch<{ contacts?: GhlContact[] }>(
    `/contacts/lookup?locationId=${encodeURIComponent(credential.locationId)}` +
      `&phone=${encodeURIComponent(e164)}&limit=20`,
    'GET',
    credential
  );

  const hit = firstContact(result).find((c) => lastTen(c.phone) === want);
  if (!hit) return null;
  return hit;
}

/* ------------------------------------------------------------------ */
/*  Create                                                            */
/* ------------------------------------------------------------------ */

export async function createContact(
  lead: { name: string; email: string; phone?: string; company?: string; title?: string },
  credential: GhlCredential,
  interestGroup?: string,
  /**
   * Tags to put on the CREATE payload itself, so the contact carries them the instant it
   * exists rather than after a follow-up request.
   *
   * This matters because GHL's "Contact Created" workflow reads tags at trigger time. A tag
   * applied one request later is a tag that workflow never sees.
   */
  createTags?: readonly string[]
): Promise<{ success: boolean; contactId?: string; error?: string }> {
  const nameParts = (lead.name || '').trim().split(/\s+/);
  const firstName = nameParts[0] || '';
  const lastName = nameParts.slice(1).join(' ') || '';

  const payload: Record<string, unknown> = {
    locationId: credential.locationId,
    email: lead.email,
  };
  const phone = toE164(lead.phone);
  if (phone) payload.phone = phone;
  // Only include name/company when provided, so a test-mode sync cannot blank real GHL data.
  if (firstName) payload.firstName = firstName;
  if (lastName) payload.lastName = lastName;
  if (lead.company) payload.companyName = lead.company;

  /**
   * `customFields` stays tied to `interestGroup` ALONE and is never written for `createTags`.
   * A GHL custom field has to exist in the destination sub-account before anything can be
   * written to it, and writing to one that does not exist fails quietly, so a classification
   * tag must never drag a custom-field write along behind it.
   */
  const createPayloadTags = [...(interestGroup ? [interestGroup] : []), ...(createTags ?? [])];
  if (createPayloadTags.length > 0) {
    payload.tags = Array.from(new Set(createPayloadTags));
  }
  if (interestGroup) {
    payload.customFields = [customFieldWrite('interestgroup', interestGroup)];
  }

  const result = await ghlV2Fetch<{ contact?: { id?: string } }>('/contacts', 'POST', credential, payload);
  if (!result.success) return { success: false, error: result.error };

  const contactId = result.data?.contact?.id;
  if (!contactId) {
    // A 2xx that does not name the contact is a contract violation, not a success: returning
    // success here would persist a null ghl_contact_id and report the lead as synced.
    return { success: false, error: 'GHL created a contact but returned no id' };
  }
  return { success: true, contactId };
}

/* ------------------------------------------------------------------ */
/*  Update                                                            */
/* ------------------------------------------------------------------ */

/**
 * Patch a contact. `locationId` is deliberately NOT sent: it is absent from v2's update
 * schema, and sending an unlisted field is how a 422 appears months later.
 */
export async function updateContact(
  contactId: string,
  fields: Record<string, unknown>,
  credential: GhlCredential
): Promise<GhlResult<{ succeeded?: boolean; contact?: GhlContact }>> {
  return ghlV2Fetch(`/contacts/${encodeURIComponent(contactId)}`, 'PUT', credential, fields);
}

/** Set one custom field on an existing contact, in v2's array shape. */
export async function updateContactCustomField(
  contactId: string,
  key: string,
  value: string,
  credential: GhlCredential
): Promise<GhlResult> {
  return updateContact(contactId, { customFields: [customFieldWrite(key, value)] }, credential);
}

/* ------------------------------------------------------------------ */
/*  Tags                                                              */
/* ------------------------------------------------------------------ */

/** Append a tag. v2's add-tags endpoint appends; only upsert replaces. Idempotent in GHL. */
export async function addContactTag(
  contactId: string,
  tag: string,
  credential: GhlCredential
): Promise<void> {
  const result = await ghlV2Fetch(
    `/contacts/${encodeURIComponent(contactId)}/tags`,
    'POST',
    credential,
    { tags: [tag] }
  );
  if (!result.success) {
    console.warn(`[GHL] Failed to add tag "${tag}" to ${contactId}: ${result.error}`);
  }
}

/* ------------------------------------------------------------------ */
/*  Notes                                                             */
/* ------------------------------------------------------------------ */

/**
 * Add a note.
 *
 * The trailing slash v1 required is gone, and `userId` is optional. v2 marks this endpoint
 * DEPRECATED without naming a replacement, so it is used as documented and flagged for review
 * rather than guessed at.
 */
export async function addContactNote(
  contactId: string,
  note: string,
  credential: GhlCredential
): Promise<void> {
  const result = await ghlV2Fetch(
    `/contacts/${encodeURIComponent(contactId)}/notes`,
    'POST',
    credential,
    { body: note }
  );
  if (!result.success) {
    console.warn(`[GHL] Failed to add note to ${contactId}: ${result.error}`);
  }
}
