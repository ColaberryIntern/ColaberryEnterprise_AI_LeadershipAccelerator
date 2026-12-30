import type { Box } from '../../../services/flyerJobApi';

/**
 * Where each verified drop sits on the admin pin view (FJ1). Pure. No tiles, no maps service: the points are projected
 * onto a plain SVG (equirectangular, with longitude shrunk by cos(latitude) so a kilometer is the same length both
 * ways). The view fits the pins (padded, at least MIN_SPAN_KM across) and never extends past the job's bounding box,
 * because pins 150 m apart would overlap if drawn on the whole Dallas box.
 */
export interface Pin { id: string; label: string; lat: number; lng: number }
export interface PlacedPin extends Pin { x: number; y: number; osm: string }
export interface PinLayout { width: number; height: number; view: Box; pins: PlacedPin[]; kmPerPx: number }

const KM_PER_DEG_LAT = 111.195;
export const MIN_SPAN_KM = 2;

export function osmLink(lat: number, lng: number): string {
  const la = lat.toFixed(5);
  const lo = lng.toFixed(5);
  return `https://www.openstreetmap.org/?mlat=${la}&mlon=${lo}#map=17/${la}/${lo}`;
}

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

/** The part of the box to draw: the pins' extent, padded 20%, at least MIN_SPAN_KM each way, clamped to the box. */
export function viewFor(pins: Pin[], box: Box): Box {
  if (pins.length === 0) return { ...box };
  const lats = pins.map((p) => p.lat);
  const lngs = pins.map((p) => p.lng);
  const midLat = (Math.min(...lats) + Math.max(...lats)) / 2;
  const minLatSpan = MIN_SPAN_KM / KM_PER_DEG_LAT;
  const minLngSpan = MIN_SPAN_KM / (KM_PER_DEG_LAT * Math.cos((midLat * Math.PI) / 180));
  const grow = (lo: number, hi: number, min: number): [number, number] => {
    const span = Math.max((hi - lo) * 1.4, min);
    const mid = (lo + hi) / 2;
    return [mid - span / 2, mid + span / 2];
  };
  const [minLat, maxLat] = grow(Math.min(...lats), Math.max(...lats), minLatSpan);
  const [minLng, maxLng] = grow(Math.min(...lngs), Math.max(...lngs), minLngSpan);
  return {
    minLat: clamp(minLat, box.minLat, box.maxLat), maxLat: clamp(maxLat, box.minLat, box.maxLat),
    minLng: clamp(minLng, box.minLng, box.maxLng), maxLng: clamp(maxLng, box.minLng, box.maxLng),
  };
}

/** Pins outside the box are left off (the server never verifies one; this keeps a bad row from breaking the drawing). */
export function layoutPins(all: Pin[], box: Box, width = 640): PinLayout {
  const pins = all.filter((p) => p.lat >= box.minLat && p.lat <= box.maxLat && p.lng >= box.minLng && p.lng <= box.maxLng);
  const view = viewFor(pins, box);
  const midLat = (view.minLat + view.maxLat) / 2;
  const cos = Math.cos((midLat * Math.PI) / 180);
  const wKm = (view.maxLng - view.minLng) * KM_PER_DEG_LAT * cos;
  const hKm = (view.maxLat - view.minLat) * KM_PER_DEG_LAT;
  const height = Math.max(120, Math.round(width * (hKm / wKm)));
  return {
    width, height, view, kmPerPx: wKm / width,
    pins: pins.map((p) => ({
      ...p,
      x: ((p.lng - view.minLng) / (view.maxLng - view.minLng)) * width,
      y: ((view.maxLat - p.lat) / (view.maxLat - view.minLat)) * height,
      osm: osmLink(p.lat, p.lng),
    })),
  };
}
