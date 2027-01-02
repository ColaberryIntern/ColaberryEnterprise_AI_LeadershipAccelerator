import { Op, UniqueConstraintError } from 'sequelize';
import { sequelize } from '../../config/database';
import { FieldLeadSource } from '../../models/synapseConnectModels';

/**
 * Data access for field_lead_sources (SC1.2). leadSourceService holds the rules; this module only reads and writes, so
 * the rules are tested against an in-memory store with the same unique keys and this file stays a thin, reviewed layer.
 *
 * Unique keys it relies on (db/ensureSynapseConnectSchema.ts): uq_field_lead_sources_slug, _code, _one_default and
 * _one_active (created_by WHERE is_active). insert() reports a unique violation as { conflict: <field> } instead of
 * throwing, so the service can reuse the existing row (slug) or draw a new code (code).
 */
export interface FieldSourceRow {
  id: string;
  slug: string;
  code: string;
  name: string;
  kind: 'event' | 'walk' | 'meeting' | 'standing';
  city: string | null;
  area: string | null;
  starts_on: string | null;
  ends_on: string | null;
  audience: string | null;
  primary_objective: string | null;
  secondary_objective: string | null;
  follow_up_preference: string | null;
  lead_source_id: string | null;
  brand_event_id: string | null;
  is_default: boolean;
  is_active: boolean;
  created_by: string | null;
  /** SP1.3: the Solution Pack this code lands on (its try-it page, not the card). Absent or null: the card. */
  solution_pack_id?: string | null;
  /** SP2.2: the referral partner (alumni_referral_profiles.id) whose own pack code this is. Absent or null: nobody's. */
  referral_profile_id?: string | null;
  created_at: Date;
}

export type NewFieldSource = Omit<FieldSourceRow, 'id' | 'is_default' | 'is_active' | 'created_at'>;
export type InsertResult = { row: FieldSourceRow } | { conflict: 'slug' | 'code' | 'other' };

export interface LeadSourceStore {
  findBySlug(slug: string): Promise<FieldSourceRow | null>;
  findByCode(code: string): Promise<FieldSourceRow | null>;
  findById(id: string): Promise<FieldSourceRow | null>;
  findDefault(): Promise<FieldSourceRow | null>;
  findActive(adminId: string): Promise<FieldSourceRow | null>;
  list(limit: number): Promise<FieldSourceRow[]>;
  insert(row: NewFieldSource): Promise<InsertResult>;
  /** Atomically: every source of this admin inactive, then `id` active. */
  activate(adminId: string, id: string): Promise<void>;
  deactivateAll(adminId: string): Promise<void>;
}

const plain = (m: FieldLeadSource | null): FieldSourceRow | null => (m ? (m.get({ plain: true }) as FieldSourceRow) : null);

/** Which unique key a violation hit, from the constraint/index name Postgres reports. */
export function conflictField(err: UniqueConstraintError): 'slug' | 'code' | 'other' {
  const name = String((err.parent as { constraint?: string } | undefined)?.constraint || (err as { original?: { constraint?: string } }).original?.constraint || '');
  if (name.endsWith('_slug')) return 'slug';
  if (name.endsWith('_code')) return 'code';
  const fields = Object.keys(err.fields || {});
  if (fields.includes('slug')) return 'slug';
  if (fields.includes('code')) return 'code';
  return 'other';
}

export const sequelizeLeadSourceStore: LeadSourceStore = {
  async findBySlug(slug) { return plain(await FieldLeadSource.findOne({ where: { slug } })); },
  async findByCode(code) { return plain(await FieldLeadSource.findOne({ where: { code } })); },
  async findById(id) { return plain(await FieldLeadSource.findByPk(id)); },
  async findDefault() { return plain(await FieldLeadSource.findOne({ where: { is_default: true } })); },
  async findActive(adminId) { return plain(await FieldLeadSource.findOne({ where: { created_by: adminId, is_active: true } })); },
  async list(limit) {
    const rows = await FieldLeadSource.findAll({ order: [['is_default', 'DESC'], ['created_at', 'DESC']], limit });
    return rows.map((r) => plain(r) as FieldSourceRow);
  },
  async insert(row) {
    try {
      return { row: plain(await FieldLeadSource.create({ ...row, is_default: false, is_active: false })) as FieldSourceRow };
    } catch (err: unknown) {
      if (err instanceof UniqueConstraintError) return { conflict: conflictField(err) };
      throw err;
    }
  },
  async activate(adminId, id) {
    await sequelize.transaction(async (transaction) => {
      await FieldLeadSource.update({ is_active: false }, { where: { created_by: adminId, is_active: true, id: { [Op.ne]: id } }, transaction });
      await FieldLeadSource.update({ is_active: true }, { where: { id, created_by: adminId }, transaction });
    });
  },
  async deactivateAll(adminId) {
    await FieldLeadSource.update({ is_active: false }, { where: { created_by: adminId, is_active: true } });
  },
};
