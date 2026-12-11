import { liveFlags, type ProgressFlags } from './govProgressFlags';
import type { ProgressCardRow } from './govProgressStore';

/**
 * govProgressCards (GP4 attempt 2, CC-20261205-sch1). The queue's gov cards carry the progress poster's two flags, so
 * "Basecamp updates paused" and "No update in 2 working days" show on Ali's Active projects cards WITHOUT opening one
 * (attempt 1 drew them only from the record, which a card reads when opened).
 * ONE batched read for every listed contract (the same shape as GP1b's withNeedCounts). A failed read leaves every card's
 * flags unset (unknown, never a false "all quiet") and logs one warn. Read only: nothing is written but the lazy cursor
 * table's CREATE IF NOT EXISTS.
 */
export type ProgressRowsReader = (ids: string[]) => Promise<ProgressCardRow[]>;

export const sqlProgressRows: ProgressRowsReader = async (ids) =>
  (await import('./govProgressStore')).progressStore().progressRows(ids);

/** The cards with `progress` added; on a failed read, the cards unchanged and one warn. */
export async function withProgressFlags<T extends { projectId: string }>(cards: readonly T[], now: Date,
  read: ProgressRowsReader = sqlProgressRows, warn: (event: string, err: unknown) => void = () => undefined): Promise<Array<T & { progress?: ProgressFlags }>> {
  if (!cards.length) return [];
  const ids = [...new Set(cards.map((c) => c.projectId))];
  let byId: Map<string, ProgressFlags>;
  try {
    const rows = await read(ids);
    byId = new Map(rows.map((r) => [r.projectId, liveFlags(r, now, r.working)]));
  } catch (err) {
    warn('gov_progress_flags_failed', err);
    return cards.map((c) => ({ ...c }));
  }
  return cards.map((c) => (byId.has(c.projectId) ? { ...c, progress: byId.get(c.projectId)! } : { ...c }));
}
