import { TOWNS } from './dallasPlaces';
import type { PlannedStop } from './flyerJobTypes';

/**
 * Planned stops (FJ4): where each flyer is meant to go, in the order Ali pasted them. A plan only. Whether a drop counts
 * is still decided by the phone's GPS point and photo (flyerDropRules), so a tasker may post nearby when a place says no.
 *
 * Directions are a plain Google Maps link that the tasker's own phone opens. There is no key, no account, no cost and no
 * call from this server, so there is nothing here to time out or retry. Not handled: an address that does not exist or
 * is misspelled; we look nothing up, so the maps app is the first thing to notice.
 */
export const MAX_STOP_NAME = 120;
export const MAX_STOP_ADDRESS = 300;
/** Source names hold at most 200 characters; this leaves room for "Flyer JAB12CD-100 - " and the town. */
const MAX_LABEL = 100;

const HAS_STATE_OR_ZIP = /\b(TX|Texas)\b|\b\d{5}(-\d{4})?\s*$/i;
/** An address that already names a town keeps it: adding the start town would send the tasker to the wrong one. */
const NAMES_A_TOWN = new RegExp(`,\\s*(${TOWNS.map((t) => t[0]).join('|')})\\b`, 'i');

export function directionsUrl(stop: PlannedStop, town: string | null): string {
  const address = HAS_STATE_OR_ZIP.test(stop.address) ? stop.address : [stop.address, NAMES_A_TOWN.test(stop.address) ? null : town, 'TX'].filter(Boolean).join(', ');
  const destination = address.toLowerCase().startsWith(stop.name.toLowerCase()) ? address : `${stop.name}, ${address}`;
  return `https://www.google.com/maps/dir/?api=1&travelmode=driving&destination=${encodeURIComponent(destination)}`;
}

/** Same address twice: the second flyer would be refused by the 150 m rule, so the list is refused up front. */
export function repeatedAddress(stops: readonly PlannedStop[]): string | null {
  const seen = new Set<string>();
  for (const s of stops) {
    const key = s.address.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    if (seen.has(key)) return s.address;
    seen.add(key);
  }
  return null;
}

export const stopLabel = (s: PlannedStop): string => s.name.slice(0, MAX_LABEL).trim();

export const stopView = (stop: PlannedStop | null, town: string | null) =>
  (stop ? { ...stop, directions_url: directionsUrl(stop, town) } : null);
