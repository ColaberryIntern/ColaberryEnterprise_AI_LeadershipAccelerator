import { z } from 'zod';
import { generateCode } from '../synapseConnect/leadSourceService';
import type { FieldSourceRow, LeadSourceStore } from '../synapseConnect/leadSourceStore';
import { PACK_SLUG } from './packSchema';
import type { PackStore } from './packStore';

/**
 * Field sources that land on a Solution Pack (SP1.3): one per flyer drop, e.g. INS01..INS30 for the insurance test.
 * Each opens /solutions/<slug>?s=<code> and is counted on card performance.
 *
 * Input: the outreach list as it comes, an array of rows { code: "INS07", name: "<agency>", city, ...anything else }.
 * Only code, name and city are read; phone, address, website and the rest are ignored and never stored. The list
 * holds real businesses, so it is never committed: tests use a synthetic fixture.
 *
 * Shape of each source (it matches the existing flyer walk sources): kind 'walk', no starts_on or ends_on, city from
 * the row, name "INS07 <agency name>", solution_pack_id set, the registry lead source attached like createSource.
 *
 * The QR code is GENERATED (generateCode, the createSource rule), not "ins07": a sequential, guessable code would let
 * anyone walk ins01..ins30 and plant scans on another business's flyer. The INS ref rides in the name and the slug.
 *
 * Idempotent by slug pack-<pack>-<ref>: a rerun with the same list creates 0. A slug that exists on another pack is a
 * conflict and is never changed. Dry run by default (the script): planMint reads only; applyMint writes 'create' rows.
 */
export const REF = /^[A-Za-z]{2,6}\d{1,4}$/;

const AGENCY_ROW = z.object({
  code: z.string().trim().regex(REF, 'a ref like INS07'),
  name: z.string().trim().min(1).max(140),
  city: z.string().trim().max(120).optional().nullable(),
}).passthrough();

export const MINT_LIST = z.array(AGENCY_ROW).min(1).max(500).refine((rows) => {
  const refs = rows.map((r) => r.code.toUpperCase());
  return new Set(refs).size === refs.length;
}, 'each code once');

export type MintAction = 'create' | 'exists' | 'conflict';
export interface MintPlanRow { slug: string; ref: string; name: string; city: string | null; code: string | null; action: MintAction; reason?: string }
export interface MintPlan { packId: string; packSlug: string; rows: MintPlanRow[] }

export class MintError extends Error {
  constructor(readonly errorClass: 'ValidationError' | 'NotFound', message: string) { super(message); this.name = errorClass; }
}

export interface MintDeps { sources: LeadSourceStore; packs: Pick<PackStore, 'findBySlug'>; code?: () => string }

export function mintSlug(packSlug: string, ref: string): string {
  return `pack-${packSlug}-${ref.toLowerCase()}`;
}

/** "INS07 <agency name>", capped to the source name column. */
export function mintName(ref: string, name: string): string {
  return `${ref.toUpperCase()} ${name}`.slice(0, 200);
}

export async function planMint(raw: unknown, packSlug: string, deps: MintDeps): Promise<MintPlan> {
  if (!PACK_SLUG.test(packSlug)) throw new MintError('ValidationError', `bad pack slug ${packSlug}`);
  const parsed = MINT_LIST.safeParse(raw);
  if (!parsed.success) throw new MintError('ValidationError', parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '));
  const pack = await deps.packs.findBySlug(packSlug);
  if (!pack) throw new MintError('NotFound', `no solution pack ${packSlug}`);
  const rows: MintPlanRow[] = [];
  for (const r of parsed.data) {
    const ref = r.code.toUpperCase();
    const slug = mintSlug(pack.slug, ref);
    const base = { slug, ref, name: mintName(ref, r.name), city: r.city || null };
    const existing = await deps.sources.findBySlug(slug);
    if (!existing) { rows.push({ ...base, code: null, action: 'create' }); continue; }
    const same = existing.solution_pack_id === pack.id;
    rows.push({ ...base, code: existing.code, action: same ? 'exists' : 'conflict', ...(same ? {} : { reason: 'slug exists on another pack' }) });
  }
  return { packId: pack.id, packSlug: pack.slug, rows };
}

/** Insert the plan's 'create' rows. A generated code that collides draws again (5 tries, the createSource rule). */
export async function applyMint(plan: MintPlan, deps: MintDeps): Promise<{ created: FieldSourceRow[]; skipped: MintPlanRow[] }> {
  const created: FieldSourceRow[] = [];
  const skipped: MintPlanRow[] = [];
  const registry = (await deps.sources.findDefault())?.lead_source_id ?? null;
  for (const row of plan.rows) {
    if (row.action !== 'create') { skipped.push(row); continue; }
    let done = false;
    for (let attempt = 0; attempt < 5 && !done; attempt++) {
      const res = await deps.sources.insert({
        slug: row.slug, code: (deps.code ?? generateCode)(), name: row.name, kind: 'walk', city: row.city, area: null,
        starts_on: null, ends_on: null, audience: null, primary_objective: null, secondary_objective: null,
        follow_up_preference: null, lead_source_id: registry, brand_event_id: null, created_by: null, solution_pack_id: plan.packId,
      });
      if ('row' in res) { created.push(res.row); done = true; continue; }
      // The slug raced another writer: report it, never overwrite. A code collision draws again.
      if (res.conflict !== 'code') { skipped.push({ ...row, action: 'conflict', reason: `insert hit the ${res.conflict} key` }); done = true; }
    }
    if (!done) skipped.push({ ...row, action: 'conflict', reason: 'no unused generated code after 5 attempts' });
  }
  return { created, skipped };
}
