import { QueryTypes, type Transaction } from 'sequelize';
import { sequelize } from '../../config/database';
import { WorkflowError } from '../content/contentWorkflowService';
import { currentValue, editedGrid, type GridField, type ProposalDraft, type ProposalEvidence } from './gridProposals';
import type { ProgramEdit } from './programEdit';
import { sequelizeProgramStore, type ProgramView } from './programStore';

/**
 * Grid proposals in the database (Release 5, W4), and Ali's decision on one.
 *
 * WRITE ONCE. A draft is inserted with ON CONFLICT DO NOTHING on (brand, slot, field, from, to, week), so the Monday job's
 * 15-minute ticks, or a re-run, write each proposal once. A dismissal of the same change within 28 days stops a new one.
 *
 * APPROVE, ONE TRANSACTION: lock the proposal row, lock and re-read the program, refuse with 409 if the slot no longer
 * holds from_value (someone edited the grid; the proposal has expired), apply the change through programStore.applyEdit
 * (its program_edits row is the audit record) inside the same transaction, mark the proposal approved. Any failure rolls
 * all of it back, so the proposal stays pending and the grid unchanged. Approving twice is a 200 no-op.
 *
 * REFUSED: another brand's proposal or an unknown id answers 404, like a missing one. Deciding the opposite way after a
 * decision is a 409.
 */
export type ProposalState = 'pending' | 'approved' | 'dismissed';
export interface StoredProposal {
  id: string; brand_id: string; week_start: string; slot_key: string; field: GridField; from_value: string; to_value: string;
  reason: string; evidence: ProposalEvidence; state: ProposalState; decided_by: string | null; decided_at: string | null; created_at: string;
}
export type ChangeKey = Pick<ProposalDraft, 'brand_id' | 'slot_key' | 'field' | 'from_value' | 'to_value'>;

export interface ProposalTx {
  lockProposal(brandId: string, id: string): Promise<StoredProposal | null>;
  /** The program, read after its row is locked for this transaction. */
  lockProgram(brandId: string): Promise<ProgramView | null>;
  applyEdit(programId: string, edit: ProgramEdit, actorId: string | null): Promise<{ changed: string[] }>;
  markDecided(id: string, state: Exclude<ProposalState, 'pending'>, actorId: string | null, at: Date): Promise<void>;
}
export interface ProposalStore {
  insert(d: ProposalDraft): Promise<boolean>;
  dismissedSince(key: ChangeKey, since: Date): Promise<boolean>;
  pending(brandId: string): Promise<StoredProposal[]>;
  transaction<T>(fn: (tx: ProposalTx) => Promise<T>): Promise<T>;
}

export interface Decision { id: string; state: Exclude<ProposalState, 'pending'>; changed: boolean }

export async function decideProposal(
  brandId: string, id: string, action: 'approve' | 'dismiss', actorId: string | null, store: ProposalStore, now: () => Date = () => new Date(),
): Promise<Decision> {
  return store.transaction(async (tx) => {
    const p = await tx.lockProposal(brandId, id);
    if (!p) throw new WorkflowError('That grid change is not one of this brand\'s.', 404, 'NotFound');
    const target = action === 'approve' ? 'approved' : 'dismissed';
    if (p.state === target) return { id, state: target, changed: false };
    if (p.state !== 'pending') throw new WorkflowError(`That grid change was already ${p.state}.`, 409, 'Conflict');
    if (action === 'dismiss') {
      await tx.markDecided(id, 'dismissed', actorId, now());
      return { id, state: 'dismissed', changed: true };
    }
    const program = await tx.lockProgram(brandId);
    if (!program) throw new WorkflowError('This brand has no content program.', 404, 'NoProgram');
    const grid = editedGrid(program, p.slot_key, p.field, p.to_value);
    if (!grid || currentValue(program, p.slot_key, p.field) !== p.from_value) {
      throw new WorkflowError(`The grid changed since this was proposed: ${p.slot_key} no longer has ${p.field} "${p.from_value}".`, 409, 'Expired');
    }
    await tx.applyEdit(program.id, { slot_grid: grid as ProgramEdit['slot_grid'] }, actorId);
    await tx.markDecided(id, 'approved', actorId, now());
    return { id, state: 'approved', changed: true };
  });
}

const COLUMNS = `id::text AS id, brand_id::text AS brand_id, to_char(week_start, 'YYYY-MM-DD') AS week_start, slot_key, field, from_value,
  to_value, reason, evidence, state, decided_by::text AS decided_by, decided_at, created_at`;
const toProposal = (r: Record<string, unknown>): StoredProposal => ({
  ...(r as unknown as StoredProposal),
  decided_at: r.decided_at ? new Date(r.decided_at as string).toISOString() : null, created_at: new Date(r.created_at as string).toISOString(),
});

function txOf(transaction: Transaction): ProposalTx {
  return {
    async lockProposal(brandId, id) {
      const rows = await sequelize.query<Record<string, unknown>>(
        `SELECT ${COLUMNS} FROM brand_content_grid_proposals WHERE id = :id AND brand_id = :brandId FOR UPDATE`,
        { replacements: { id, brandId }, type: QueryTypes.SELECT, transaction },
      );
      return rows[0] ? toProposal(rows[0]) : null;
    },
    async lockProgram(brandId) {
      await sequelize.query('SELECT id FROM brand_content_programs WHERE brand_id = :brandId FOR UPDATE', { replacements: { brandId }, type: QueryTypes.SELECT, transaction });
      return sequelizeProgramStore.getByBrand(brandId, transaction);
    },
    async applyEdit(programId, edit, actorId) {
      const { changed } = await sequelizeProgramStore.applyEdit(programId, edit, actorId, transaction);
      return { changed };
    },
    async markDecided(id, state, actorId, at) {
      await sequelize.query(
        'UPDATE brand_content_grid_proposals SET state = :state, decided_by = :actorId, decided_at = :at WHERE id = :id',
        { replacements: { id, state, actorId, at }, transaction },
      );
    },
  };
}

export const sequelizeProposalStore: ProposalStore = {
  async insert(d) {
    const rows = await sequelize.query<{ id: string }>(
      `INSERT INTO brand_content_grid_proposals (brand_id, week_start, slot_key, field, from_value, to_value, reason, evidence)
       VALUES (:brand_id, :week_start, :slot_key, :field, :from_value, :to_value, :reason, CAST(:evidence AS JSONB))
       ON CONFLICT (brand_id, slot_key, field, from_value, to_value, week_start) DO NOTHING RETURNING id`,
      { replacements: { ...d, evidence: JSON.stringify(d.evidence) }, type: QueryTypes.SELECT },
    );
    return rows.length > 0;
  },
  async dismissedSince(key, since) {
    const rows = await sequelize.query(
      `SELECT 1 FROM brand_content_grid_proposals WHERE brand_id = :brand_id AND slot_key = :slot_key AND field = :field
          AND from_value = :from_value AND to_value = :to_value AND state = 'dismissed' AND decided_at > :since LIMIT 1`,
      { replacements: { ...key, since }, type: QueryTypes.SELECT },
    );
    return rows.length > 0;
  },
  async pending(brandId) {
    const rows = await sequelize.query<Record<string, unknown>>(
      `SELECT ${COLUMNS} FROM brand_content_grid_proposals WHERE brand_id = :brandId AND state = 'pending' ORDER BY created_at, id`,
      { replacements: { brandId }, type: QueryTypes.SELECT },
    );
    return rows.map(toProposal);
  },
  transaction: (fn) => sequelize.transaction((t) => fn(txOf(t))),
};
