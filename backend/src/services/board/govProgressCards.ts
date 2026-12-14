import { liveFlags, withActivityAt, type ProgressFlags } from './govProgressFlags';
import type { ProgressCardRow } from './govProgressStore';

/**
 * govProgressCards (GP4 attempt 2, CC-20261205-sch1). The queue's gov cards carry the progress poster's two flags, so
 * "Basecamp updates paused" and "No update in 2 working days" show on Ali's Active projects cards WITHOUT opening one
 * (attempt 1 drew them only from the record, which a card reads when opened).
 * ONE batched read for every listed contract (the same shape as GP1b's withNeedCounts). A failed read leaves every card's
 * flags unset (unknown, never a false "all quiet") and logs one warn. Read only: nothing is written but the lazy cursor
 * table's CREATE IF NOT EXISTS.
 * CC-20261211-7558: `bcAt` gives each contract's newest Basecamp activity from the feed's cache (never a Basecamp call on the
 * poll), so a contract the interns are updating on Basecamp is not flagged "No update". A failing bcAt is ignored.
 */
export type ProgressRowsReader = (ids: string[]) => Promise<ProgressCardRow[]>;

export const sqlProgressRows: ProgressRowsReader = async (ids) =>
  (await import('./govProgressStore')).progressStore().progressRows(ids);

/** The cards with `progress` added; on a failed read, the cards unchanged and one warn. */
export async function withProgressFlags<T extends { projectId: string }>(cards: readonly T[], now: Date,
  read: ProgressRowsReader = sqlProgressRows, warn: (event: string, err: unknown) => void = () => undefined,
  bcAt: (projectId: string) => string | null = () => null): Promise<Array<T & { progress?: ProgressFlags }>> {
  if (!cards.length) return [];
  const ids = [...new Set(cards.map((c) => c.projectId))];
  let byId: Map<string, ProgressFlags>;
  try {
    const rows = await read(ids);
    const atOf = (id: string) => { try { return bcAt(id); } catch (err) { warn('gov_bc_activity_peek_failed', err); return null; } };
    byId = new Map(rows.map((r) => [r.projectId, liveFlags(withActivityAt(r, atOf(r.projectId)), now, r.working)]));
  } catch (err) {
    warn('gov_progress_flags_failed', err);
    return cards.map((c) => ({ ...c }));
  }
  return cards.map((c) => (byId.has(c.projectId) ? { ...c, progress: byId.get(c.projectId)! } : { ...c }));
}
