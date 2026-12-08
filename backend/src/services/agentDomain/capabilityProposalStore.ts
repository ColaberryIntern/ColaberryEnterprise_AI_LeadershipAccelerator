import { QueryTypes, type Transaction } from 'sequelize';
import { sequelize } from '../../config/database';
import type { ProposalSource, ProposalStatus } from './capabilityProposals';

/**
 * Postgres for capability proposals (AB1.2). Every write is idempotent:
 *   create   INSERT ... ON CONFLICT (domain_key, capability_key) DO NOTHING; a repeat returns the existing row, created false.
 *   move     UPDATE ... WHERE id = :id AND status = :from, in one transaction with its decision row; if the status already
 *            moved, nothing is written and `changed` is false.
 * Failure: errors propagate to the route, which logs the class and answers 500. No retries here (a write is never retried
 * blindly); the person presses again and the status guard makes that safe.
 */
export interface ProposalRow {
  id: string; domainKey: string; capabilityKey: string; title: string; summary: string; source: ProposalSource; status: ProposalStatus;
  proposedBy: string; score: unknown; scoreOverride: unknown; createdAt: string; updatedAt: string;
  /** AB3.2: why the build is paused, or null when it is not. */
  pausedNote: string | null;
  /** AB4.3: the manager's open "Not yet" note at the hand-over, or null. */
  handoverNote: string | null;
}
export interface DecisionRow { stage: string; verdict: string; note: string; decidedBy: string; viewingAs: string | null; decidedAt: string }

const COLS = `id::text AS "id", domain_key AS "domainKey", capability_key AS "capabilityKey", title, summary, source, status,
  proposed_by AS "proposedBy", score, score_override AS "scoreOverride", created_at AS "createdAt", updated_at AS "updatedAt",
  paused_note AS "pausedNote", handover_note AS "handoverNote"`;
const iso = (r: ProposalRow): ProposalRow => ({ ...r, createdAt: new Date(r.createdAt).toISOString(), updatedAt: new Date(r.updatedAt).toISOString() });

export interface ProposalStore {
  list(domains: readonly string[] | 'all'): Promise<ProposalRow[]>;
  get(id: string): Promise<ProposalRow | null>;
  create(p: { domainKey: string; capabilityKey: string; title: string; summary: string; source: ProposalSource; status: ProposalStatus; proposedBy: string }): Promise<{ row: ProposalRow; created: boolean }>;
  move(id: string, from: ProposalStatus, to: ProposalStatus, d: { stage: string; verdict: string; note: string; by: string; viewingAs: string | null }): Promise<{ row: ProposalRow | null; changed: boolean }>;
  edit(id: string, fields: { title: string; summary: string }): Promise<ProposalRow | null>;
  setScore(id: string, column: 'score' | 'score_override', value: unknown): Promise<ProposalRow | null>;
  decisions(ids: readonly string[]): Promise<Map<string, DecisionRow[]>>;
  /**
   * AB4.3 "Not yet": the note and its decision row; the status stays. Guarded on the status AND on the note not already being
   * this one, so a double click (same note) writes one row; a new note later is a new decision.
   */
  note(id: string, status: ProposalStatus, d: { stage: string; verdict: string; note: string; by: string; viewingAs: string | null }): Promise<{ row: ProposalRow | null; changed: boolean }>;
  /** AB3.2: pause (note) or resume (null) a capability being built, with its decision row, in one transaction. */
  pause(id: string, note: string | null, d: { by: string; viewingAs: string | null }): Promise<{ row: ProposalRow | null; changed: boolean }>;
}

const select = async (sql: string, replacements: Record<string, unknown>, transaction?: Transaction): Promise<ProposalRow[]> =>
  ((await sequelize.query(sql, { replacements, type: QueryTypes.SELECT, transaction })) as ProposalRow[]).map(iso);

export const sqlProposalStore: ProposalStore = {
  async list(domains) {
    if (domains !== 'all' && !domains.length) return [];
    const where = domains === 'all' ? '' : 'WHERE domain_key IN (:domains)';
    return select(`SELECT ${COLS} FROM agent_capability_proposals ${where} ORDER BY updated_at DESC LIMIT 500`, { domains });
  },
  async get(id) {
    return (await select(`SELECT ${COLS} FROM agent_capability_proposals WHERE id = :id`, { id }))[0] ?? null;
  },
  async create(p) {
    const made = await select(`INSERT INTO agent_capability_proposals (domain_key, capability_key, title, summary, source, status, proposed_by)
      VALUES (:domainKey, :capabilityKey, :title, :summary, :source, :status, :proposedBy)
      ON CONFLICT (domain_key, capability_key) DO NOTHING RETURNING ${COLS}`, p);
    if (made[0]) return { row: made[0], created: true };
    const old = await select(`SELECT ${COLS} FROM agent_capability_proposals WHERE domain_key = :domainKey AND capability_key = :capabilityKey`, p);
    return { row: old[0], created: false };
  },
  async move(id, from, to, d) {
    return sequelize.transaction(async (transaction) => {
      const rows = await select(`UPDATE agent_capability_proposals SET status = :to, handover_note = NULL, updated_at = NOW() WHERE id = :id AND status = :from RETURNING ${COLS}`,
        { id, from, to }, transaction);
      if (!rows[0]) return { row: null, changed: false };
      await sequelize.query(`INSERT INTO agent_capability_decisions (proposal_id, stage, verdict, note, decided_by, viewing_as)
        VALUES (:id, :stage, :verdict, :note, :by, :viewingAs)`, { replacements: { id, ...d }, transaction });
      return { row: rows[0], changed: true };
    });
  },
  async edit(id, fields) {
    return (await select(`UPDATE agent_capability_proposals SET title = :title, summary = :summary, updated_at = NOW()
      WHERE id = :id AND status IN ('draft','sent_back') RETURNING ${COLS}`, { id, ...fields }))[0] ?? null;
  },
  async setScore(id, column, value) {
    const col = column === 'score' ? 'score' : 'score_override';
    return (await select(`UPDATE agent_capability_proposals SET ${col} = CAST(:value AS JSONB), updated_at = NOW() WHERE id = :id RETURNING ${COLS}`,
      { id, value: JSON.stringify(value) }))[0] ?? null;
  },
  async note(id, status, d) {
    return sequelize.transaction(async (transaction) => {
      const rows = await select(`UPDATE agent_capability_proposals SET handover_note = :note, updated_at = NOW()
        WHERE id = :id AND status = :status AND handover_note IS DISTINCT FROM :note RETURNING ${COLS}`, { id, status, note: d.note }, transaction);
      if (!rows[0]) return { row: null, changed: false };
      await sequelize.query(`INSERT INTO agent_capability_decisions (proposal_id, stage, verdict, note, decided_by, viewing_as)
        VALUES (:id, :stage, :verdict, :note, :by, :viewingAs)`, { replacements: { id, ...d }, transaction });
      return { row: rows[0], changed: true };
    });
  },
  async pause(id, note, d) {
    return sequelize.transaction(async (transaction) => {
      // Guarded on the current pause state, so pressing Pause (or Resume) twice records one decision.
      const guard = note == null ? 'paused_note IS NOT NULL' : 'paused_note IS NULL';
      const rows = await select(`UPDATE agent_capability_proposals SET paused_note = :note, paused_by = :by, updated_at = NOW()
        WHERE id = :id AND status = 'approved' AND ${guard} RETURNING ${COLS}`, { id, note, by: d.by }, transaction);
      if (!rows[0]) return { row: null, changed: false };
      await sequelize.query(`INSERT INTO agent_capability_decisions (proposal_id, stage, verdict, note, decided_by, viewing_as)
        VALUES (:id, 'pause', :verdict, :note, :by, :viewingAs)`, { replacements: { id, verdict: note == null ? 'resume' : 'pause', note: note ?? '', by: d.by, viewingAs: d.viewingAs }, transaction });
      return { row: rows[0], changed: true };
    });
  },
  async decisions(ids) {
    const out = new Map<string, DecisionRow[]>();
    if (!ids.length) return out;
    const rows = (await sequelize.query(`SELECT proposal_id::text AS "proposalId", stage, verdict, note, decided_by AS "decidedBy", viewing_as AS "viewingAs",
      decided_at AS "decidedAt" FROM agent_capability_decisions WHERE proposal_id IN (:ids) ORDER BY decided_at`, { replacements: { ids }, type: QueryTypes.SELECT })) as Array<DecisionRow & { proposalId: string }>;
    for (const { proposalId, ...r } of rows) {
      const list = out.get(proposalId) ?? [];
      list.push({ ...r, decidedAt: new Date(r.decidedAt).toISOString() });
      out.set(proposalId, list);
    }
    return out;
  },
};
