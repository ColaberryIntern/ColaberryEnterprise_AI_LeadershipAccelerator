import { QueryTypes } from 'sequelize';
import type { HumanNeed } from '../factory/proposal/proposalReviewTypes';

/**
 * GP1b (CC-20261205-sch1; coordinator, GP1 grade: "counts on every card ... 'open to read' hides which contracts are
 * blocked"). Each gov card on GET /api/board/queue carries `openNeeds` and `blockingNeeds` for the viewer, so the
 * Enterprise tab's Active projects shows which contracts are blocked without opening any of them.
 *
 * ONE batched read per poll, whatever the number of cards: the same three statements collectProjectNeeds runs for one
 * project, each over every card's project at once (IN (:ids)). The rows are shaped per project through the SAME pure
 * needsFromRows and needsForViewer the card's own needs list uses, so a count and the list behind it cannot disagree.
 * Blocking = a need that blocks export ('fatal').
 *
 * Failure: a read error leaves every card exactly as before (no counts; the page shows "needs: open to read") and calls
 * `warn('gov_need_counts_failed', err)` once. An empty list makes no read. Read only; each statement has a 15 s timeout.
 */
export interface NeedCounts { openNeeds: number; blockingNeeds: number }
export interface NeedRows {
  gaps: Array<{ pid: string; need: unknown; suggestions: unknown }>;
  versions: Array<{ pid: string; doc_key: string; superseded: boolean; findings: unknown; passes: boolean; gold_status: string | null }>;
  resolved: Array<{ pid: string; need_key: string }>;
}
export type NeedRowsReader = (projectIds: readonly string[]) => Promise<NeedRows>;

const READ_TIMEOUT_MS = 15_000;

async function q<T>(sql: string, ids: readonly string[]): Promise<T[]> {
  const { sequelize } = await import('../../config/database');
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(Object.assign(new Error('gov need counts read timed out'), { name: 'TimeoutError' })), READ_TIMEOUT_MS);
    timer.unref?.();
  });
  try {
    return (await Promise.race([sequelize.query(sql, { replacements: { ids: [...ids] }, type: QueryTypes.SELECT }), timeout])) as T[];
  } finally { if (timer) clearTimeout(timer); }
}

/** The rows for every project at once (the three collectProjectNeeds statements, batched). */
export const sqlNeedRows: NeedRowsReader = async (ids) => {
  const [gaps, versions, resolved] = await Promise.all([
    q<NeedRows['gaps'][number]>(`SELECT delivery_project_id::text AS pid, need, suggestions FROM gov_proposal_document_gaps
      WHERE delivery_project_id IN (:ids) AND resolution = 'open' AND need IS NOT NULL`, ids),
    q<NeedRows['versions'][number]>(`SELECT d.delivery_project_id::text AS pid, d.doc_key AS doc_key, d.superseded AS superseded, v.findings AS findings,
        v.passes AS passes, gr.status AS gold_status
      FROM gov_proposal_documents d
      JOIN gov_proposal_document_versions v ON d.current_version_id = v.id
      LEFT JOIN gov_proposal_gate_reviews gr ON gr.document_id = d.id AND gr.gate = 'gold'
      WHERE d.delivery_project_id IN (:ids)`, ids),
    q<NeedRows['resolved'][number]>(`SELECT DISTINCT delivery_project_id::text AS pid, need_key FROM gov_proposal_document_gaps
      WHERE delivery_project_id IN (:ids) AND need_key IS NOT NULL AND resolution <> 'open'`, ids),
  ]);
  return { gaps, versions, resolved };
};

/** PURE over the rows: each project's open and blocking counts, as the viewer sees its needs. */
export async function needCountsFrom(ids: readonly string[], rows: NeedRows, viewer: { isApprover: boolean }): Promise<Map<string, NeedCounts>> {
  const { needsFromRows } = await import('../factory/proposal/projectNeedsShape');
  const { needsForViewer } = await import('../factory/proposal/aggregateNeeds');
  const opts = { includePricing: viewer.isApprover, canApprove: viewer.isApprover }; // = boardGovWork.viewerOpts
  const out = new Map<string, NeedCounts>();
  for (const id of ids) {
    const needs: HumanNeed[] = needsForViewer(needsFromRows(rows.gaps.filter((g) => g.pid === id), rows.versions.filter((v) => v.pid === id),
      new Set(rows.resolved.filter((r) => r.pid === id).map((r) => r.need_key))), opts);
    out.set(id, { openNeeds: needs.length, blockingNeeds: needs.filter((n) => n.blocking === 'fatal').length });
  }
  return out;
}

/** The cards with their counts; on a failed read, the cards unchanged and one warn. */
export async function withNeedCounts<T extends { projectId: string }>(cards: readonly T[], viewer: { isApprover: boolean },
  read: NeedRowsReader = sqlNeedRows, warn: (event: string, err: unknown) => void = () => undefined): Promise<Array<T & Partial<NeedCounts>>> {
  if (!cards.length) return [];
  const ids = [...new Set(cards.map((c) => c.projectId))];
  let counts: Map<string, NeedCounts>;
  try { counts = await needCountsFrom(ids, await read(ids), viewer); } catch (err) {
    warn('gov_need_counts_failed', err);
    return cards.map((c) => ({ ...c }));
  }
  return cards.map((c) => ({ ...c, ...(counts.get(c.projectId) ?? {}) }));
}
