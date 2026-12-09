import * as sql from 'mssql';
import { env } from '../config/env';
import { dedupeAttendees, RawEventbriteAttendee } from '../utils/eventbriteSanitize';
import { createExplorerEnrollment } from './enrollmentService';
import { OPEN_HOUSE_DOOR_SOURCE_SLUG } from './leads/doorSlugs';

// Eventbrite event id for the Forward Deployed AI Engineer Accelerator Open House.
export const OPEN_HOUSE_EVENT_ID = '1992498063344';

// CCPP already runs a live Eventbrite -> CCPP pipeline: every registrant lands
// in EventBrite_EventAttendees. We read from there rather than calling the
// Eventbrite API (which cannot create registrations anyway). CCPP is only
// reachable from inside the prod network, so this runs in the backend container.
async function connectCcpp(): Promise<sql.ConnectionPool> {
  if (!env.mssqlHost || !env.mssqlUser) {
    throw new Error('MSSQL connection not configured (MSSQL_HOST / MSSQL_USER missing)');
  }
  const pool = new sql.ConnectionPool({
    server: env.mssqlHost,
    port: env.mssqlPort,
    user: env.mssqlUser,
    password: env.mssqlPass,
    database: env.mssqlDatabase,
    options: { encrypt: true, trustServerCertificate: true },
    pool: { max: 5, min: 0, idleTimeoutMillis: 30000 },
  });
  await pool.connect();
  return pool;
}

/**
 * True if this email registered for THIS event on Eventbrite — read from the
 * CCPP `EventBrite_EventAttendees` mirror. Lets the portal stop asking someone
 * to RSVP for an event they have already signed up for. Fails SOFT (returns
 * false) when CCPP is unreachable, so it never blocks the schedule.
 *
 * `eventId` is REQUIRED and deliberately has no default. It used to default to
 * OPEN_HOUSE_EVENT_ID, and the one caller relied on that default — so the portal
 * answered "has this person registered for the July 16 2026 Open House?" while
 * displaying whatever the next event actually was. All 209 registrants of that
 * completed event were reported as already RSVP'd for every later event, and
 * nobody who registered for the real next event was ever detected. A default
 * here is a correctness trap; make callers name the event.
 *
 * WHY TWO EMAIL FORMS. `EventBrite_EventAttendees.Email` stores many addresses
 * with their delimiters baked in — literally `'someone@example.com',`, a
 * fragment of a VALUES list written verbatim. Measured on production
 * 2026-09-01: 26,216 of 99,377 rows, and **100% of 2026 registrations**. So an
 * exact match on the clean form returns nothing for anyone who signed up
 * recently, and this predicate answered "no" for every current registrant.
 *
 * `publicEventsService.getRegisteredEventIds` already carried this defence
 * (commit 7df3f64c) while this function did not, which left production
 * disagreeing with itself: the Events page marked a viewer registered while the
 * Today RSVP banner kept asking them to RSVP. Verified against a real
 * registration on 2026-09-02 — the row existed, this returned false.
 *
 * Matching the corrupt shape EXACTLY rather than stripping quotes generally:
 * the corruption is uniform, an exact comparison keeps the index usable, and it
 * cannot mangle a legitimate address the way a blanket REPLACE could.
 *
 * THIS IS A DEFENSIVE READ, NOT A FIX. CCPP's ingestion still writes corrupt
 * rows and should be repaired upstream; until then this recovers both the
 * historical registrations and every new one.
 */
export async function isEmailRegisteredForOpenHouse(
  email: string,
  eventId: string,
): Promise<boolean> {
  const e = (email || '').trim().toLowerCase();
  if (!e) return false;
  let pool: sql.ConnectionPool | null = null;
  try {
    pool = await connectCcpp();
    const result = await pool
      .request()
      .input('eventId', sql.VarChar, eventId)
      .input('email', sql.VarChar, e)
      // The SAME address in the shape CCPP's ingestion actually stores.
      .input('emailWrapped', sql.VarChar, `'${e}',`)
      .query<{ n: number }>(`
        SELECT COUNT(*) AS n FROM EventBrite_EventAttendees
        WHERE EventId = @eventId
          AND (LOWER(Email) = @email OR LOWER(Email) = @emailWrapped)
      `);
    return (result.recordset?.[0]?.n || 0) > 0;
  } catch {
    return false;
  } finally {
    if (pool) { try { await pool.close(); } catch { /* ignore */ } }
  }
}

export interface OnboardSummary {
  eventId: string;
  dryRun: boolean;
  foundRows: number;
  uniqueAttendees: number;
  created: number;
  existing: number;
  errors: string[];
}

/**
 * Onboard the event's Eventbrite registrants as Explorer accounts.
 * Dry-run by default (reports counts, creates nothing). Idempotent: re-running
 * with `dryRun: false` never duplicates accounts or re-sends login links.
 */
export async function syncOpenHouseExplorers(
  opts: { dryRun?: boolean; eventId?: string } = {}
): Promise<OnboardSummary> {
  const dryRun = opts.dryRun !== false; // default TRUE (safe)
  const eventId = opts.eventId || OPEN_HOUSE_EVENT_ID;

  const pool = await connectCcpp();
  let rows: RawEventbriteAttendee[] = [];
  try {
    const result = await pool
      .request()
      .input('eventId', sql.VarChar, eventId)
      .query<RawEventbriteAttendee>(`
        SELECT EventId, AttendeeName, Email, PhoneNumber, OrderId, CreatedDate
        FROM EventBrite_EventAttendees
        WHERE EventId = @eventId
      `);
    rows = result.recordset;
  } finally {
    await pool.close();
  }

  const attendees = dedupeAttendees(rows);
  const summary: OnboardSummary = {
    eventId,
    dryRun,
    foundRows: rows.length,
    uniqueAttendees: attendees.length,
    created: 0,
    existing: 0,
    errors: [],
  };

  if (dryRun) return summary;

  for (const a of attendees) {
    try {
      const { created } = await createExplorerEnrollment({
        name: a.name,
        email: a.email,
        phone: a.phone || undefined,
        order_id: a.order_id || undefined,
        utm_source: 'eventbrite',
        utm_campaign: 'open_house',
        // Same door as the other three Open House entrances: an Eventbrite
        // registrant for this class is a Colaberry Training lead, so they are
        // attributable rather than arriving with no brand at all.
        sourceSlug: OPEN_HOUSE_DOOR_SOURCE_SLUG,
        // Stop guard R5: a bulk run over an attendee list is an automated send, so a
        // kill-switch stop holds these welcomes (a person's own sign-up stays 'login').
        welcomePurpose: 'automated',
      });
      if (created) summary.created++;
      else summary.existing++;
    } catch (err: any) {
      summary.errors.push(`${a.email}: ${err.message}`);
    }
  }

  return summary;
}
