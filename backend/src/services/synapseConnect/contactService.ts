import { z } from 'zod';
import type { ArrivalMethod, BridgeFieldSource, BridgeInput, BridgeResult } from './connectLeadBridge';
import { logConnect } from './connectLog';

/**
 * contactService (SC5.4, kit section "capture"): save what Ali captured as a contact, let him edit it, warn him about a
 * person he already has, and on Confirm turn a contact WITH an email into a lead through connectLeadBridge (form_type
 * captured_card or captured_voice, under the active lead source). A contact with no email is kept, confirmed and
 * flagged "cannot be a lead yet" with the reason. Research and drafting are later tickets (SC6).
 *
 * Idempotency: the client makes one capture_id per capture; saving it twice returns the same contact (unique index
 * uq_connect_contacts_capture_id, INSERT ... ON CONFLICT DO NOTHING). Confirm passes the contact's own correlation_id to
 * the bridge, which matches the lead by email and skips an activity it already wrote, so a double tap or a retry is
 * one lead. A second contact with the same email in the same source (uq_connect_contacts_source_email) returns the
 * existing contact instead of failing.
 *
 * Duplicate check, in this order (kit: email, then phone, then name plus company), across leads and contacts: the
 * first key with any match is returned with its matches, so the screen can offer "attach to this person".
 *
 * Failure modes: a validation failure is a ContactError (400); an unknown id is 404 (contacts are not scoped per
 * source or admin: the API is behind the single-operator allowlist, requireConnectOperator); an
 * email clash on edit is 409; the bridge refusing is recorded as lead_refused_reason and the contact stays confirmed;
 * a database error propagates (500 at the route, nothing half-written: each step is one statement). No retries.
 *
 * Not handled here: an edit after a contact has its lead does not change the lead (the lead is the record of the
 * confirm; SC6 owns later changes); a second capture whose email this source already holds returns the first contact
 * and its own other fields are not merged in.
 */

export const CAPTURE_METHODS_ALI = ['card_photo', 'voice', 'manual'] as const;
export type AliCaptureMethod = (typeof CAPTURE_METHODS_ALI)[number];
export const NO_EMAIL_REASON = 'No email yet: this contact cannot be a lead until an email is added.';
/** Until SC6's offering fit exists, a captured lead's interest is the enterprise offering. */
export const DEFAULT_INTEREST = 'enterprise';

const text = (max: number) => z.string().trim().max(max).transform((v) => (v === '' ? null : v)).nullable().optional();
export const contactFieldsSchema = z.object({
  name: text(200), title: text(200), company: text(200),
  email: z.string().trim().toLowerCase().max(320).refine((v) => v === '' || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v), 'email is not valid')
    .transform((v) => (v === '' ? null : v)).nullable().optional(),
  phone: text(50), website: text(500), city: text(120),
}).strict();
export type ContactFields = z.infer<typeof contactFieldsSchema>;
/** An edit may also carry the private note ("What did you discuss?"); it stays on the admin side. */
export const editSchema = contactFieldsSchema.extend({ private_note: z.string().trim().max(4000).transform((v) => (v === '' ? null : v)).nullable().optional() }).strict();

/** File references the capture route returns (relative to the uploads volume); nothing else is accepted. */
const HEX = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
export const PHOTO_REF = new RegExp(`^photos/${HEX}\\.jpg$`);
export const AUDIO_REF = new RegExp(`^audio/${HEX}/note\\.(webm|ogg|m4a|mp3|wav|aac|mp4)$`);

export const saveCaptureSchema = z.object({
  capture_id: z.string().trim().min(8).max(64).regex(/^[A-Za-z0-9_-]+$/),
  method: z.enum(CAPTURE_METHODS_ALI),
  fields: contactFieldsSchema,
  extraction: z.record(z.string(), z.unknown()).nullable().optional(),
  private_note: z.string().max(4000).nullable().optional(),
  photo_path: z.string().regex(PHOTO_REF, 'photo_path must be a capture file reference').nullable().optional(),
  audio_path: z.string().regex(AUDIO_REF, 'audio_path must be a capture file reference').nullable().optional(),
}).strict();
export type SaveCaptureInput = z.infer<typeof saveCaptureSchema>;

export interface ContactRow {
  id: string; capture_id: string; field_lead_source_id: string; capture_method: string; correlation_id: string;
  name: string | null; title: string | null; company: string | null; email: string | null; phone: string | null;
  website: string | null; city: string | null; status: string; lead_id: number | null; lead_refused_reason: string | null;
  duplicate_of: string | null; private_note: string | null; created_at: Date;
}
export type MatchKey = 'email' | 'phone' | 'name_company';
export interface Duplicates {
  key: MatchKey | null;
  leads: Array<{ id: number; name: string | null; email: string | null; company: string | null }>;
  contacts: Array<{ id: string; name: string | null; email: string | null; company: string | null }>;
}

export class ContactError extends Error {
  constructor(readonly status: 400 | 404 | 409, readonly errorClass: 'ValidationError' | 'NotFound' | 'EmailClash' | 'Sending', message: string) {
    super(message); this.name = 'ContactError';
  }
}

export interface ContactDeps {
  activeSource: (adminId: string | null) => Promise<BridgeFieldSource>;
  sourceById: (id: string) => Promise<BridgeFieldSource>;
  insertIfNew: (row: Omit<ContactRow, 'id' | 'status' | 'lead_id' | 'lead_refused_reason' | 'duplicate_of' | 'created_at'> & {
    extraction: Record<string, unknown> | null; photo_path: string | null; audio_path: string | null; created_by: string | null;
  }) => Promise<void>;
  byCaptureId: (captureId: string) => Promise<ContactRow | null>;
  bySourceEmail: (sourceId: string, email: string) => Promise<ContactRow | null>;
  byId: (id: string) => Promise<ContactRow | null>;
  /**
   * Updates the given columns; resolves false on the source+email unique clash. With revokeApproval, the same statement
   * also withdraws Ali's approval of the contact's unsent follow-up (connect_cards.approved_revision back to NULL), all
   * in the same statement; it resolves 'withdrawn' when an approval was actually withdrawn, and 'held' (nothing changed)
   * while a send holds the card: a retry of an interrupted send to a new address could be a second email.
   */
  update: (id: string, values: Partial<ContactRow>, opts?: { revokeApproval?: boolean }) => Promise<boolean | 'withdrawn' | 'held'>;
  leadMatches: (key: MatchKey, c: Pick<ContactRow, 'email' | 'phone' | 'name' | 'company'>) => Promise<Duplicates['leads']>;
  contactMatches: (key: MatchKey, c: Pick<ContactRow, 'id' | 'email' | 'phone' | 'name' | 'company'>) => Promise<Duplicates['contacts']>;
  bridge: (input: BridgeInput) => Promise<BridgeResult>;
  newCorrelationId: () => string;
}

function parse<T>(schema: z.ZodType<T>, input: unknown): T {
  const r = schema.safeParse(input);
  if (!r.success) throw new ContactError(400, 'ValidationError', r.error.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`).join('; '));
  return r.data;
}

/** The lead form type for how Ali captured the person; a typed contact counts as a card capture. Pure. */
export function arrivalFor(method: string): ArrivalMethod {
  return method === 'voice' ? 'captured_voice' : 'captured_card';
}

/** Which keys a contact can be matched on, in the kit's order. Pure. */
export function matchKeys(c: Pick<ContactRow, 'email' | 'phone' | 'name' | 'company'>): MatchKey[] {
  const keys: MatchKey[] = [];
  if (c.email) keys.push('email');
  if (c.phone && c.phone.replace(/\D/g, '').length >= 7) keys.push('phone');
  if (c.name && c.company) keys.push('name_company');
  return keys;
}

/** Save one capture. The same capture_id twice, or the same email in the same source, returns the existing contact. */
export async function saveCapture(input: unknown, adminId: string | null, deps: ContactDeps): Promise<{ contact: ContactRow; created: boolean; duplicates: Duplicates }> {
  const body = parse(saveCaptureSchema, input);
  const again = await deps.byCaptureId(body.capture_id);
  if (again) return { contact: again, created: false, duplicates: await findDuplicates(again, deps) };
  const source = await deps.activeSource(adminId);
  const f = body.fields;
  await deps.insertIfNew({
    capture_id: body.capture_id, field_lead_source_id: source.id, capture_method: body.method, correlation_id: deps.newCorrelationId(),
    name: f.name ?? null, title: f.title ?? null, company: f.company ?? null, email: f.email ?? null, phone: f.phone ?? null,
    website: f.website ?? null, city: f.city ?? null, private_note: body.private_note ?? null, extraction: body.extraction ?? null,
    photo_path: body.photo_path ?? null, audio_path: body.audio_path ?? null, created_by: adminId,
  });
  const mine = await deps.byCaptureId(body.capture_id);
  if (mine) {
    logConnect({ level: 'info', event: 'synapse_connect_capture_received', correlationId: mine.correlation_id, outcome: 'success', context: { contact_id: mine.id, method: body.method } });
    return { contact: mine, created: true, duplicates: await findDuplicates(mine, deps) };
  }
  const sameEmail = f.email ? await deps.bySourceEmail(source.id, f.email) : null;
  if (!sameEmail) throw new Error('connect contact insert neither created a row nor found a conflicting one');
  return { contact: sameEmail, created: false, duplicates: await findDuplicates(sameEmail, deps) };
}

/** Matches for the first key that finds anyone: leads and other contacts. */
export async function findDuplicates(c: ContactRow, deps: ContactDeps): Promise<Duplicates> {
  for (const key of matchKeys(c)) {
    const [leads, contacts] = await Promise.all([deps.leadMatches(key, c), deps.contactMatches(key, c)]);
    if (leads.length || contacts.length) return { key, leads, contacts };
  }
  return { key: null, leads: [], contacts: [] };
}

async function load(id: string, deps: ContactDeps): Promise<ContactRow> {
  const c = await deps.byId(id);
  if (!c) throw new ContactError(404, 'NotFound', 'No such contact.');
  return c;
}

/** True when the edit changes who the follow-up goes to or greets: the email or the name. Pure. */
export function changesRecipient(before: Pick<ContactRow, 'email' | 'name'>, values: Partial<ContactRow>): boolean {
  return (values.email !== undefined && (values.email ?? null) !== (before.email ?? null))
    || (values.name !== undefined && (values.name ?? null) !== (before.name ?? null));
}

/**
 * Edit fields before or after confirming. An email already used by another contact in this source is a 409.
 * An edit that changes the email or the name withdraws any approval of the unsent follow-up, in the same statement, so
 * an approved email can never go to an address (or a name) Ali did not approve: the send needs a fresh approval.
 */
export async function editContact(id: string, input: unknown, deps: ContactDeps): Promise<{ contact: ContactRow; duplicates: Duplicates }> {
  const patch = parse(editSchema, input);
  const before = await load(id, deps);
  const values = Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined)) as Partial<ContactRow>;
  const revokeApproval = changesRecipient(before, values);
  const updated = Object.keys(values).length ? await deps.update(id, values, { revokeApproval }) : true;
  if (!updated) throw new ContactError(409, 'EmailClash', 'Another contact from this event already has that email.');
  if (updated === 'held') throw new ContactError(409, 'Sending', 'A follow-up to this contact is being sent. Change the email or name once it has finished.');
  if (updated === 'withdrawn') logConnect({ level: 'info', event: 'synapse_connect_approval_withdrawn', correlationId: before.correlation_id, outcome: 'success', context: { contact_id: id, reason: 'recipient_edited' } });
  const contact = await load(id, deps);
  return { contact, duplicates: await findDuplicates(contact, deps) };
}

/** Attach this capture to a contact Ali already has: this one is marked a duplicate and the existing one is returned. */
export async function attachToContact(id: string, existingId: string, deps: ContactDeps): Promise<ContactRow> {
  if (id === existingId) throw new ContactError(400, 'ValidationError', 'A contact cannot be attached to itself.');
  await load(id, deps);
  const existing = await load(existingId, deps);
  await deps.update(id, { duplicate_of: existing.id });
  return existing;
}

/** Confirm. With an email: one lead through the bridge. Without: confirmed, flagged with the reason. Safe to repeat. */
export async function confirmContact(id: string, deps: ContactDeps): Promise<{ contact: ContactRow; lead: BridgeResult | null }> {
  const c = await load(id, deps);
  if (!c.name) throw new ContactError(400, 'ValidationError', 'Add a name before confirming.');
  if (c.lead_id) return { contact: c, lead: { outcome: 'attached', leadId: c.lead_id, matchedBy: 'email' } };
  if (!c.email) {
    if (c.status === 'captured' || c.lead_refused_reason !== NO_EMAIL_REASON) await deps.update(id, { status: c.status === 'captured' ? 'confirmed' : c.status, lead_refused_reason: NO_EMAIL_REASON });
    logConnect({ level: 'info', event: 'synapse_connect_contact_confirmed', correlationId: c.correlation_id, outcome: 'partial', context: { contact_id: id, lead: 'no_email' } });
    return { contact: await load(id, deps), lead: null };
  }
  // The lead goes under the source the contact was captured in (active at capture time), even if Ali has moved on.
  const source = await deps.sourceById(c.field_lead_source_id);
  const result = await deps.bridge({
    method: arrivalFor(c.capture_method), name: c.name, email: c.email, phone: c.phone ?? undefined, company: c.company ?? undefined,
    title: c.title ?? undefined, interest_area: DEFAULT_INTEREST, message: '', consent_contact: false, fieldSource: source,
    visitorId: null, correlationId: c.correlation_id,
  });
  const values: Partial<ContactRow> = result.outcome === 'refused'
    ? { status: c.status === 'captured' ? 'confirmed' : c.status, lead_refused_reason: result.reason.slice(0, 200) }
    : { status: c.status === 'captured' ? 'confirmed' : c.status, lead_id: result.leadId, lead_refused_reason: null };
  await deps.update(id, values);
  logConnect({ level: 'info', event: 'synapse_connect_contact_confirmed', correlationId: c.correlation_id, outcome: result.outcome === 'refused' ? 'partial' : 'success',
    context: { contact_id: id, lead: result.outcome } });
  return { contact: await load(id, deps), lead: result };
}
