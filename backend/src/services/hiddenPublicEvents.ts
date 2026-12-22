import type { OpenHouseView } from './openHouseTypes';

/**
 * Public events we have decided not to show, from our side, while they are still live in Eventbrite.
 *
 * WHY (Ali, 2026-12-22). The AI Friday sessions on Christmas Day and New Year's Day are live in
 * Eventbrite, but no session runs on either day. The person who manages Eventbrite was out, and
 * Maya's overnight digest would have listed the Christmas session as the only event of the week.
 * Ali: "You can cancel from our side." Cancelling in Eventbrite is still the real fix (it also
 * notifies registrants); this list only stops OUR surfaces (the portal Events page, the next-event
 * chip, and every Maya email built from them) from advertising an event that will not happen.
 *
 * The list is the system setting `hidden_public_event_ids`: an array of CCPP `EventId` strings.
 * Editing it takes effect within the public-events cache TTL (10 minutes). Remove an id once the
 * event is cancelled in Eventbrite or has passed; a stale id is harmless.
 *
 * Fails OPEN: if the setting cannot be read, nothing is hidden and the failure is logged. Hiding
 * real events because a settings read failed would be a worse outage than showing one we meant to
 * hide, and the miss is visible in the log.
 */
export const HIDDEN_PUBLIC_EVENTS_SETTING = 'hidden_public_event_ids';

/** The stored value, made safe: only non-empty strings and numbers, as strings. */
export function normalizeHiddenIds(raw: unknown): Set<string> {
  if (!Array.isArray(raw)) return new Set();
  return new Set(
    raw
      .filter((v) => (typeof v === 'string' && v.trim() !== '') || (typeof v === 'number' && Number.isFinite(v)))
      .map((v) => String(v).trim()),
  );
}

/** Drop the hidden events. Pure. */
export function withoutHidden(events: OpenHouseView[], hidden: Set<string>): OpenHouseView[] {
  if (hidden.size === 0) return events;
  return events.filter((e) => !hidden.has(String(e.id)));
}

/** Read the setting. Never throws: on failure, hides nothing and logs why. */
export async function readHiddenPublicEventIds(
  read: (key: string) => Promise<unknown> = async (key) => (await import('./settingsService')).getSetting(key),
): Promise<Set<string>> {
  try {
    return normalizeHiddenIds(await read(HIDDEN_PUBLIC_EVENTS_SETTING));
  } catch (err: unknown) {
    console.error(JSON.stringify({
      timestamp: new Date().toISOString(), level: 'warn', service: 'backend',
      event: 'hidden_public_events_unreadable', outcome: 'partial',
      error_class: err instanceof Error ? err.name : 'UnknownError',
      context: { fallback: 'nothing_hidden' },
    }));
    return new Set();
  }
}
