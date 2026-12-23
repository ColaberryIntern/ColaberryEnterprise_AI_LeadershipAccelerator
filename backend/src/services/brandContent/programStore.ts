import { sequelize } from '../../config/database';
import { BrandContentProducer, BrandContentProgram, BrandContentProgramEdit } from '../../models/brandContentModels';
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
  /** Given `transaction`, read inside it (Release 5, W4: the approve re-read under the program row lock). */
  getByBrand(brandId: string, transaction?: import('sequelize').Transaction): Promise<ProgramView | null>;
  /**
   * Applies the edit against the row as it stands under a row lock, so the recorded before-values are
   * the ones actually replaced even when two edits race. An edit that changes nothing writes nothing.
   * Given `transaction` (Release 5, W4: approving a grid proposal), it runs inside the caller's transaction, so the
   * change, its history row and the proposal's decision commit or roll back together.
   */
  applyEdit(programId: string, edit: ProgramEdit, actorAdminId: string | null, transaction?: import('sequelize').Transaction): Promise<{ program: ProgramView; changed: string[] }>;
  history(programId: string, limit: number): Promise<HistoryRow[]>;
}

/**
 * The brand's producers (BE6.2) live in brand_content_producers, not on the program row, but read and edit as one more
 * program field, producer_admin_ids, sorted so the same set always compares equal.
 */
async function producersOf(brandIds: string[], transaction?: import('sequelize').Transaction): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>(brandIds.map((b) => [b, []]));
  if (brandIds.length === 0) return out;
  const rows = await BrandContentProducer.findAll({ where: { brand_id: brandIds }, transaction });
  for (const r of rows) out.get(r.brand_id)?.push(r.admin_id);
  for (const ids of out.values()) ids.sort();
  return out;
}

const brandIdOf = (row: BrandContentProgram): string => String((row.get({ plain: true }) as Record<string, unknown>).brand_id);

function view(row: BrandContentProgram, producers: string[] = []): ProgramView {
  const plain = row.get({ plain: true }) as Record<string, unknown>;
  const fields: Record<string, unknown> = {};
  for (const f of PROGRAM_FIELDS) fields[f] = f === 'daily_ai_cap_usd' && plain[f] != null ? Number(plain[f]) : plain[f];
  fields.producer_admin_ids = producers;
  return {
    id: String(plain.id), tenant_id: String(plain.tenant_id), brand_id: String(plain.brand_id),
    fields, updated_at: new Date(plain.updated_at as string).toISOString(),
  };
}

export const sequelizeProgramStore: ProgramStore = {
  async getByBrand(brandId, transaction) {
    const row = await BrandContentProgram.findOne({ where: { brand_id: brandId }, transaction });
    return row ? view(row, (await producersOf([brandIdOf(row)], transaction)).get(brandIdOf(row))) : null;
  },
  async applyEdit(programId, edit, actorAdminId, outer) {
    const run = <T>(fn: (t: import('sequelize').Transaction) => Promise<T>): Promise<T> => (outer ? fn(outer) : sequelize.transaction(fn));
    return run(async (transaction) => {
      const row = await BrandContentProgram.findByPk(programId, { transaction, lock: transaction.LOCK.UPDATE });
      if (!row) throw Object.assign(new Error('Program not found'), { name: 'NotFoundError' });
      const brandId = brandIdOf(row);
      const before = (await producersOf([brandId], transaction)).get(brandId) ?? [];
      const { producer_admin_ids: producerEdit, ...columns } = edit;
      const next = producerEdit ? [...producerEdit].sort() : undefined;
      const diff = diffProgram(view(row, before).fields, next ? { ...edit, producer_admin_ids: next } : edit);
      const changed = Object.keys(diff);
      if (changed.length === 0) return { program: view(row, before), changed };
      if (Object.keys(columns).length > 0) await row.update({ ...columns, updated_at: new Date() }, { transaction });
      else await row.update({ updated_at: new Date() }, { transaction });
      if (next && diff.producer_admin_ids) {
        await BrandContentProducer.destroy({ where: { brand_id: brandId }, transaction });
        for (const adminId of next) await BrandContentProducer.create({ brand_id: brandId, admin_id: adminId, added_by: actorAdminId }, { transaction });
      }
      await BrandContentProgramEdit.create({ program_id: programId, actor_admin_id: actorAdminId, diff }, { transaction });
      return { program: view(row, next ?? before), changed };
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
  const producers = await producersOf(rows.map(brandIdOf));
  return rows.map((r) => view(r, producers.get(brandIdOf(r))));
}
