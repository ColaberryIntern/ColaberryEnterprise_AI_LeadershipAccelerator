import { sequelize } from '../../config/database';
import { BrandContentProgram, BrandContentProgramEdit } from '../../models/brandContentModels';
import { diffProgram, type ProgramEdit } from './programEdit';

/**
 * Reads and writes for the content program (BE1.4). An edit and its history row are written in ONE
 * transaction, so a program can never change without a record of who changed it (BCE-23).
 */

export const PROGRAM_FIELDS = [
  'voice', 'pillars', 'slot_grid', 'series', 'ctas', 'approver_admin_id', 'channel_account_id', 'landing_page_id',
  'link_placement', 'autonomy_level', 'digest_time_local', 'daily_ai_cap_usd', 'clip_cutter_enabled', 'enabled',
] as const;

export interface ProgramView {
  id: string;
  tenant_id: string;
  brand_id: string;
  fields: Record<string, unknown>;
  updated_at: string;
}

export interface HistoryRow {
  id: string;
  actor_admin_id: string | null;
  diff: Record<string, { before: unknown; after: unknown }>;
  created_at: string;
}

export interface ProgramStore {
  getByBrand(brandId: string): Promise<ProgramView | null>;
  /**
   * Applies the edit against the row as it stands under a row lock, so the recorded before-values are
   * the ones actually replaced even when two edits race. An edit that changes nothing writes nothing.
   */
  applyEdit(programId: string, edit: ProgramEdit, actorAdminId: string | null): Promise<{ program: ProgramView; changed: string[] }>;
  history(programId: string, limit: number): Promise<HistoryRow[]>;
}

function view(row: BrandContentProgram): ProgramView {
  const plain = row.get({ plain: true }) as Record<string, unknown>;
  const fields: Record<string, unknown> = {};
  for (const f of PROGRAM_FIELDS) fields[f] = f === 'daily_ai_cap_usd' && plain[f] != null ? Number(plain[f]) : plain[f];
  return {
    id: String(plain.id), tenant_id: String(plain.tenant_id), brand_id: String(plain.brand_id),
    fields, updated_at: new Date(plain.updated_at as string).toISOString(),
  };
}

export const sequelizeProgramStore: ProgramStore = {
  async getByBrand(brandId) {
    const row = await BrandContentProgram.findOne({ where: { brand_id: brandId } });
    return row ? view(row) : null;
  },
  async applyEdit(programId, edit, actorAdminId) {
    return sequelize.transaction(async (transaction) => {
      const row = await BrandContentProgram.findByPk(programId, { transaction, lock: transaction.LOCK.UPDATE });
      if (!row) throw Object.assign(new Error('Program not found'), { name: 'NotFoundError' });
      const diff = diffProgram(view(row).fields, edit);
      const changed = Object.keys(diff);
      if (changed.length === 0) return { program: view(row), changed };
      await row.update({ ...edit, updated_at: new Date() }, { transaction });
      await BrandContentProgramEdit.create({ program_id: programId, actor_admin_id: actorAdminId, diff }, { transaction });
      return { program: view(row), changed };
    });
  },
  async history(programId, limit) {
    const rows = await BrandContentProgramEdit.findAll({ where: { program_id: programId }, order: [['created_at', 'DESC']], limit });
    return rows.map((r) => {
      const p = r.get({ plain: true }) as Record<string, unknown>;
      return {
        id: String(p.id), actor_admin_id: (p.actor_admin_id as string | null) ?? null,
        diff: p.diff as HistoryRow['diff'], created_at: new Date(p.created_at as string).toISOString(),
      };
    });
  },
};

/** Every content program (BE2.3: SYNAPSE asks which brands its signed-in person approves). A handful of rows. */
export async function listPrograms(): Promise<ProgramView[]> {
  const rows = await BrandContentProgram.findAll({ order: [['created_at', 'ASC']] });
  return rows.map(view);
}
