/**
 * When a flyer drop counts (FJ1). Pure functions only: no clock, no database, no I/O, so every rule is a unit test.
 * The server decides; nothing the phone says about "verified" is trusted.
 *
 * A drop is VERIFIED only when all of these hold:
 *   1. it has a stored photo and a GPS point (the route refuses a drop without either with a 400 before this runs);
 *   2. the point is inside the greater-Dallas box below;
 *   3. it is at least MIN_DROP_SPACING_M (haversine) from every other verified drop in the same job;
 *   4. its card has no counted drop yet (the store returns the existing drop instead; this function never sees it).
 * Otherwise it is REJECTED with one stated reason, recorded so the admin can see what happened. A rejected drop does not
 * count, so the tasker can try again at a different spot.
 */

/**
 * Greater Dallas, roughly Denton/McKinney to Mansfield/Ennis and Weatherford-side to Forney. Edges are inclusive.
 * A flyer job outside this box needs a new constant (and a new release); the box is not configurable per job on purpose,
 * so a typo in an admin form cannot open the whole map.
 */
export const DALLAS_BOX = { minLat: 32.55, maxLat: 33.4, minLng: -97.55, maxLng: -96.4 } as const;
export type Box = { minLat: number; maxLat: number; minLng: number; maxLng: number };

/** Two flyers closer than this are treated as the same spot (one board, two flyers). */
export const MIN_DROP_SPACING_M = 150;

/** The places a tasker can pick. The phone shows the labels; the database stores the key. */
export const PLACE_TYPES = [
  ['coffee_shop', 'Coffee shop'], ['library', 'Library'], ['grocery', 'Grocery'], ['gym', 'Gym'],
  ['community_center', 'Community center'], ['laundromat', 'Laundromat'], ['apartment_lobby', 'Apartment lobby'],
  ['auto_parts', 'Auto parts store'], ['shipping', 'Shipping or print shop'], ['coworking', 'Coworking space'], ['other', 'Other'],
] as const;
export type PlaceType = (typeof PLACE_TYPES)[number][0];
export const PLACE_TYPE_KEYS = PLACE_TYPES.map(([k]) => k) as [PlaceType, ...PlaceType[]];
const LABELS: Record<string, string> = Object.fromEntries(PLACE_TYPES);

export const REJECT_REASONS = ['missing_photo', 'missing_gps', 'outside_area', 'too_close'] as const;
export type RejectReason = (typeof REJECT_REASONS)[number];

export interface Point { lat: number; lng: number }

const EARTH_RADIUS_M = 6_371_008.8;
const rad = (d: number): number => (d * Math.PI) / 180;

/** Great-circle distance in meters. */
export function haversineM(a: Point, b: Point): number {
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function insideBox(p: Point, box: Box = DALLAS_BOX): boolean {
  return p.lat >= box.minLat && p.lat <= box.maxLat && p.lng >= box.minLng && p.lng <= box.maxLng;
}

export interface DropEvidence {
  photoRef: string | null;
  lat: number | null;
  lng: number | null;
}
export type DropVerdict = { outcome: 'verified' } | { outcome: 'rejected'; reason: RejectReason };

/** The verdict for one new drop, given the job's other verified points. */
export function evaluateDrop(evidence: DropEvidence, otherVerified: readonly Point[], box: Box = DALLAS_BOX): DropVerdict {
  if (!evidence.photoRef) return { outcome: 'rejected', reason: 'missing_photo' };
  if (evidence.lat === null || evidence.lng === null || !Number.isFinite(evidence.lat) || !Number.isFinite(evidence.lng)) {
    return { outcome: 'rejected', reason: 'missing_gps' };
  }
  const p = { lat: evidence.lat, lng: evidence.lng };
  if (!insideBox(p, box)) return { outcome: 'rejected', reason: 'outside_area' };
  if (otherVerified.some((o) => haversineM(p, o) < MIN_DROP_SPACING_M)) return { outcome: 'rejected', reason: 'too_close' };
  return { outcome: 'verified' };
}

/** What the tasker reads when a drop is rejected. No em dashes; plain words. */
export const REJECT_MESSAGES: Record<RejectReason, string> = {
  missing_photo: 'Add a photo of the posted flyer.',
  missing_gps: 'Your location did not come through. Tap "I\'m here" again.',
  outside_area: 'This spot is outside the job area.',
  too_close: 'This spot is within 150 m of another flyer in this job. Pick a different place.',
};

export const placeLabel = (key: string): string => LABELS[key] ?? 'Other';

/**
 * The write-back to field_lead_sources.area (VARCHAR 160): "<place type> @ <lat>,<lng>" at 5 decimals (about 1 m), so
 * the card performance page shows where each card is. Lower-case place label, as Ali reads it in a sentence.
 */
export function areaLabel(placeType: string, p: Point): string {
  return `${placeLabel(placeType).toLowerCase()} @ ${p.lat.toFixed(5)},${p.lng.toFixed(5)}`.slice(0, 160);
}
