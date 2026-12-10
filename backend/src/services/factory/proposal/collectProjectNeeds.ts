import { QueryTypes } from 'sequelize';
import { sequelize } from '../../../config/database';
import type { HumanNeed } from './proposalReviewTypes';
import { needsFromRows, type NeedVersionRow } from './projectNeedsShape';

export { isHumanNeed, dropResolved, extractNeeds, needsFromRows, type NeedVersionRow } from './projectNeedsShape';

/**
 * collectProjectNeeds — the one open-needs list for a project, server-side (v3 §V1.4). It pulls every typed
 * HumanNeed from the two sources that carry them today — open gap rows (each `[PLACEHOLDER]` reconciled into a gap
 * with a `need`) and the human-resolver findings on each document's current version — and runs them through
 * `aggregateNeeds` (dedupe by key, fatal first, by how many documents each unblocks). Fail-soft: a read error yields
 * an empty list. The blueprint `needs_input` forms, unverified-story decisions, demo-URL setting and the Gold package
 * approval are layered on as those sources land (V2); the pure `extractNeeds` keeps the shaping testable without a DB.
 */

export async function collectProjectNeeds(deliveryProjectId: string): Promise<HumanNeed[]> {
  if (!deliveryProjectId) return [];
  try {
    const gaps = await sequelize.query<{ need: unknown; suggestions: unknown }>(
      "SELECT need, suggestions FROM gov_proposal_document_gaps WHERE delivery_project_id = $1 AND resolution = 'open' AND need IS NOT NULL",
      { bind: [deliveryProjectId], type: QueryTypes.SELECT },
    );
    // Per-document current-version findings + pass state + Gold-gate state — feeds both the human-resolver needs and
    // the T13 Gold package approval need (surfaced only when every eligible document passes and Gold isn't yet given).
    const versions = await sequelize.query<NeedVersionRow>(
      `SELECT d.doc_key AS doc_key, d.superseded AS superseded, v.findings AS findings, v.passes AS passes,
              gr.status AS gold_status
         FROM gov_proposal_documents d
         JOIN gov_proposal_document_versions v ON d.current_version_id = v.id
         LEFT JOIN gov_proposal_gate_reviews gr ON gr.document_id = d.id AND gr.gate = 'gold'
        WHERE d.delivery_project_id = $1`,
      { bind: [deliveryProjectId], type: QueryTypes.SELECT },
    );
    const resolved = await sequelize.query<{ need_key: string }>(
      "SELECT DISTINCT need_key FROM gov_proposal_document_gaps WHERE delivery_project_id = $1 AND need_key IS NOT NULL AND resolution <> 'open'",
      { bind: [deliveryProjectId], type: QueryTypes.SELECT },
    );
    return needsFromRows(gaps, versions, new Set(resolved.map((r) => r.need_key)));
  } catch {
    return [];
  }
}
