/**
 * The Open House registrant list for the Admissions screen (board request a7cc9323, 2026-12-17).
 *
 * WHY. Admissions staff need to call and email the people registered for the next Open House. The Admissions screen
 * showed only counts, and its one link went to the Marketing attendees page, which is gated to the `campaigns` section
 * that an Admissions Ops holder such as Taiwo (lead_intake + admissions_ops) does not hold, so the link dead-ended.
 *
 * WHAT. One row per distinct person registered for the current Open House, from BOTH rosters
 * (reconcileOpenHouseAttendees: our own open_house_registrations plus Eventbrite's roster in CCPP), with a phone number
 * and, for Eventbrite-only people, a name taken from the most recently updated lead with the same address. Neither
 * roster stores a phone, so `phone` is null when no lead matches: an absent phone is shown as absent, never guessed.
 *
 * FAILURE MODES. A CCPP outage does not fail this: the reconciliation reports `eventbrite.status: 'unavailable'` and
 * our own registrants are still listed. A failed lead lookup does not fail it either: phones come back null and
 * `phones_status` says 'unavailable', so a missing phone is never mistaken for "we have none". A Postgres failure in our
 * own roster propagates (there is nothing worth showing); the route turns it into a 500 that leaks nothing. No retries:
 * the read is cheap and the operator reloads.
 *
 * PRIVACY. Returns real names, addresses and phones, so the route is behind requireAdmin AND requireSection
 * ('admissions_ops'). Nothing here logs an address or a phone. READ ONLY: one SELECT with bound replacements.
 */
import { QueryTypes } from 'sequelize';
import { sequelize } from '../../../config/database';
import { reconcileOpenHouseAttendees, type RosterStatus } from '../../attendeeReconciliation';

export type RegisteredVia = 'our_form' | 'eventbrite' | 'both';

export interface OpenHouseRegistrant {
  readonly name: string | null;
  readonly email: string;
  readonly phone: string | null;
  readonly registered_via: RegisteredVia;
  /** When they used our form. Null for an Eventbrite-only registrant (the CCPP read carries no time). */
  readonly registered_at: string | null;
}

export interface OpenHouseRegistrantList {
  readonly generated_at: string;
  readonly event: { readonly event_id: string; readonly name: string; readonly starts_at: string | null } | null;
  readonly eventbrite_status: RosterStatus;
  readonly phones_status: 'ok' | 'unavailable';
  readonly registrants: readonly OpenHouseRegistrant[];
}

interface LeadContactRow { email: string; name: string | null; phone: string | null }

const clean = (s: string | null | undefined): string | null => {
  const t = String(s ?? '').trim();
  return t ? t : null;
};

/** The most recently updated lead per address, with its phone and name. One query, addresses bound. */
export async function readLeadContacts(emails: readonly string[]): Promise<Map<string, LeadContactRow>> {
  if (!emails.length) return new Map();
  const rows = await sequelize.query<LeadContactRow>(`
    SELECT DISTINCT ON (LOWER(TRIM(l.email))) LOWER(TRIM(l.email)) AS email, l.name, l.phone
      FROM leads l
     WHERE LOWER(TRIM(l.email)) IN (:emails)
     ORDER BY LOWER(TRIM(l.email)), (NULLIF(TRIM(l.phone), '') IS NULL), l.updated_at DESC NULLS LAST`,
  { replacements: { emails: [...emails] }, type: QueryTypes.SELECT });
  return new Map(rows.map((r) => [r.email, r]));
}

/** Registrants who used our form first (newest first, as the roster returns them), then Eventbrite-only people. */
export async function buildOpenHouseRegistrants(now: Date): Promise<OpenHouseRegistrantList> {
  const rec = await reconcileOpenHouseAttendees();
  const base = { generated_at: now.toISOString(), eventbrite_status: rec.eventbrite.status };
  if (!rec.event) return { ...base, event: null, phones_status: 'ok', registrants: [] };

  const ours = rec.ours.registrants.map((r) => ({
    name: clean(r.name), email: r.email, registered_at: r.registered_at,
    registered_via: (r.on_eventbrite ? 'both' : 'our_form') as RegisteredVia,
  }));
  const seen = new Set(ours.map((r) => r.email));
  const ebOnly = rec.eventbrite.only_on_eventbrite.filter((e) => e && !seen.has(e))
    .map((email) => ({ name: null as string | null, email, registered_at: null as string | null, registered_via: 'eventbrite' as RegisteredVia }));
  const people = [...ours, ...ebOnly];

  let contacts = new Map<string, LeadContactRow>();
  let phonesStatus: 'ok' | 'unavailable' = 'ok';
  try {
    contacts = await readLeadContacts(people.map((p) => p.email));
  } catch (err) {
    phonesStatus = 'unavailable';
    console.error(JSON.stringify({ timestamp: new Date().toISOString(), level: 'warn', service: 'backend',
      event: 'open_house_registrant_phones_unavailable', outcome: 'partial',
      error_class: err instanceof Error ? err.constructor.name : 'UnknownError', context: { people: people.length } }));
  }

  const registrants = people.map((p) => {
    const lead = contacts.get(p.email);
    return { ...p, name: p.name ?? clean(lead?.name), phone: clean(lead?.phone) };
  });
  return {
    ...base, phones_status: phonesStatus, registrants,
    event: { event_id: rec.event.event_id, name: rec.event.name, starts_at: rec.event.starts_at },
  };
}
