import { PRINT_STORES, TOWNS, type PrintChain } from './dallasPlaces';
import { haversineM } from './flyerDropRules';

/** The print shops nearest a job's start town (FJ2). Pure, from the fixed list; straight-line miles, not driving. */
export interface NearbyStore { chain: PrintChain; address: string | null; lat: number; lng: number; miles: number }
export const STORES_PER_CHAIN = 3;
const M_PER_MILE = 1609.344;

export function nearbyStores(town: string | null, perChain = STORES_PER_CHAIN): NearbyStore[] {
  const start = TOWNS.find((t) => t[0] === town);
  if (!start) return [];
  const from = { lat: start[1], lng: start[2] };
  const all = PRINT_STORES
    .map(([chain, address, lat, lng]) => ({ chain, address, lat, lng, miles: Math.round((haversineM(from, { lat, lng }) / M_PER_MILE) * 10) / 10 }))
    .sort((a, b) => a.miles - b.miles);
  return (['fedex_office', 'ups_store'] as const).flatMap((c) => all.filter((s) => s.chain === c).slice(0, perChain));
}
