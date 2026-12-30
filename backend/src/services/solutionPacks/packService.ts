import { isDeepStrictEqual } from 'util';
import { parsePack, type SolutionPackInput, type SolutionPackRow } from './packSchema';
import { sequelizePackStore, type PackStore } from './packStore';

/**
 * Solution Pack rules (SP1.1, SP1.2). Pure decisions over an injected PackStore.
 *
 * - create: a new slug only (a second create of the same slug is a SlugTaken refusal, 409 at the route).
 * - update: every field replaced; the slug in the body must equal the one in the path. A slug is never renamed,
 *   because the printed QR codes and flyers carry it.
 * - upsert (the seed script): idempotent by slug. Same record twice: 'unchanged', nothing written.
 * - packForVisitor: only a 'live' pack is served publicly. A draft is served to an admin only (preview), and to
 *   everyone else it does not exist (404, the same answer as an unknown slug, so a draft's slug cannot be probed).
 */
export class PackError extends Error {
  constructor(readonly errorClass: 'NotFound' | 'SlugTaken' | 'SlugMismatch', message: string) {
    super(message);
    this.name = errorClass;
  }
}

export interface PackDeps { store: PackStore }
export const defaultPackDeps: PackDeps = { store: sequelizePackStore };

export const listPacks = (deps: PackDeps = defaultPackDeps): Promise<SolutionPackRow[]> => deps.store.list();

export async function getPack(slug: string, deps: PackDeps = defaultPackDeps): Promise<SolutionPackRow> {
  const pack = await deps.store.findBySlug(slug);
  if (!pack) throw new PackError('NotFound', `no solution pack ${slug}`);
  return pack;
}

export async function createPack(raw: unknown, deps: PackDeps = defaultPackDeps): Promise<SolutionPackRow> {
  const pack = parsePack(raw);
  const res = await deps.store.insert(pack);
  if ('conflict' in res) throw new PackError('SlugTaken', `a solution pack with slug ${pack.slug} already exists`);
  return res.row;
}

export async function updatePack(slug: string, raw: unknown, deps: PackDeps = defaultPackDeps): Promise<SolutionPackRow> {
  const pack = parsePack(raw);
  if (pack.slug !== slug) throw new PackError('SlugMismatch', 'the slug cannot change: printed codes and flyers carry it');
  const row = await deps.store.update(slug, pack);
  if (!row) throw new PackError('NotFound', `no solution pack ${slug}`);
  return row;
}

/** The fields a pack record compares on (no id, no timestamps). */
export function recordOf(row: SolutionPackInput | SolutionPackRow): SolutionPackInput {
  const { id: _id, created_at: _c, updated_at: _u, ...record } = row as SolutionPackRow;
  return record;
}

export type UpsertOutcome = 'created' | 'updated' | 'unchanged';

/** What upsertPack would do, without writing. */
export async function planUpsert(raw: unknown, deps: PackDeps = defaultPackDeps): Promise<{ pack: SolutionPackInput; outcome: UpsertOutcome; changed: string[] }> {
  const pack = parsePack(raw);
  const existing = await deps.store.findBySlug(pack.slug);
  if (!existing) return { pack, outcome: 'created', changed: Object.keys(pack) };
  const before = recordOf(existing);
  const changed = (Object.keys(pack) as Array<keyof SolutionPackInput>).filter((k) => !isDeepStrictEqual(before[k], pack[k]));
  return { pack, outcome: changed.length ? 'updated' : 'unchanged', changed };
}

/** Idempotent by slug: create, replace, or write nothing when the stored record already equals this one. */
export async function upsertPack(raw: unknown, deps: PackDeps = defaultPackDeps): Promise<{ outcome: UpsertOutcome; changed: string[] }> {
  const plan = await planUpsert(raw, deps);
  if (plan.outcome === 'unchanged') return { outcome: 'unchanged', changed: [] };
  if (plan.outcome === 'created') {
    const res = await deps.store.insert(plan.pack);
    // A concurrent seed created it between the read and the insert: replace instead, same end state.
    if ('conflict' in res) await deps.store.update(plan.pack.slug, plan.pack);
    return { outcome: 'conflict' in res ? 'updated' : 'created', changed: plan.changed };
  }
  await deps.store.update(plan.pack.slug, plan.pack);
  return { outcome: 'updated', changed: plan.changed };
}

/** The pack a visitor may see: live for everyone, draft only for an admin preview; null otherwise. */
export async function packForVisitor(slug: string, adminPreview: boolean, deps: PackDeps = defaultPackDeps): Promise<SolutionPackRow | null> {
  const pack = await deps.store.findBySlug(slug);
  if (!pack) return null;
  if (pack.status === 'live' || adminPreview) return pack;
  return null;
}
