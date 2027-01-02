import type { z } from 'zod';
import type { OneClickBody } from '../../schemas/flyerJobSchemas';
import { createSource } from '../synapseConnect/leadSourceService';
import { placeLabel } from './flyerDropRules';
import { createFlyerJob, type CreatedJob, type FlyerDeps } from './flyerJobService';
import { stopLabel } from './flyerStops';
import { DuplicateRequestError, type JobRow } from './flyerJobTypes';

/**
 * The one-click flyer job (FJ2): mint one walk source per board, then the job over them, in one request.
 *
 * Sources go through leadSourceService.createSource with no owner and no end date, so they all count at once (PR 5031).
 *
 * If it fails: request_id (minted by the form) is the idempotency key. Its first 6 characters are in every source name,
 * and createSource returns the existing row for a name it has seen that day, so a retry after a failure half way reuses
 * the sources already made. A repeat after success, or a double click, returns the first job ({ existing: true }) and
 * never a second one. No retry here: the form keeps its request_id and the admin clicks again.
 * Not handled: a retry on a later Central day than the failure mints new sources; the unused ones have no job and no
 * printed card, so nothing can scan them.
 */
export type OneClickInput = z.infer<typeof OneClickBody>;
export type MintSource = (raw: unknown, adminId: string | null) => Promise<{ source: { id: string } }>;
export interface OneClickDeps extends FlyerDeps { mintSource?: MintSource }

export const jobTag = (requestId: string): string => `J${requestId.slice(0, 6).toUpperCase()}`;

/** Every board of the job, in route order: the pasted stops (FJ4), or the mix's place types in the order given. */
export function boardNames(input: Pick<OneClickInput, 'request_id' | 'town' | 'mix' | 'stops'>): Array<{ name: string; area: string }> {
  const labels = input.stops.length > 0 ? input.stops.map(stopLabel) : input.mix.flatMap((m) => Array.from({ length: m.count }, () => placeLabel(m.place_type)));
  return labels.map((area, i) => ({ area, name: `Flyer ${jobTag(input.request_id)}-${String(i + 1).padStart(2, '0')} - ${area} - ${input.town}` }));
}

export async function createOneClickJob(input: OneClickInput, adminId: string | null, deps: OneClickDeps): Promise<CreatedJob | { job: JobRow; existing: true }> {
  const before = await deps.store.findJobByRequestId(input.request_id);
  if (before) return { job: before, existing: true };
  const mint = deps.mintSource ?? ((raw, admin) => createSource(raw, admin));
  const ids: string[] = [];
  for (const b of boardNames(input)) {
    const { source } = await mint({ name: b.name, kind: 'walk', city: input.town, area: b.area, audience: 'Local small-business owners', primary_objective: 'flyer_test' }, null);
    ids.push(source.id);
  }
  try {
    return await createFlyerJob({
      name: `${input.town}, ${ids.length} boards (${jobTag(input.request_id)})`, source_ids: ids, area: input.town, budget_cents: input.budget_cents,
      request_id: input.request_id, stops: input.stops, pickup: { name: input.pickup_name, store: null, address: null, order_ref: null, notes: null },
    }, adminId, deps);
  } catch (err) {
    const first = err instanceof DuplicateRequestError ? await deps.store.findJobByRequestId(input.request_id) : null;
    if (!first) throw err;
    return { job: first, existing: true };
  }
}
