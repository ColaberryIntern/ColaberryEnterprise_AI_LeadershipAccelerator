import { Op, QueryTypes, fn, col, where as sqlWhere } from 'sequelize';
import { sequelize } from '../../../config/database';
import AlumniReferralProfile from '../../../models/AlumniReferralProfile';
import { FieldLeadSource } from '../../../models/synapseConnectModels';
import type { FieldSourceRow } from '../../synapseConnect/leadSourceStore';

/**
 * Read-only data access for referral partners (SP2.2): the partner profiles (alumni_referral_profiles, the existing
 * alumni referral system), the partners' own pack codes (field_lead_sources.referral_profile_id), and each code's funnel
 * counts. Thin and reviewed; the rules live in partnerSources.ts / partnerView.ts and are tested on in-memory stores.
 *
 * The funnel applies the card performance exclusions exactly: a session with is_internal or is_scanner never counts.
 * visits = sessions on the code, demos_tried = sessions with a pack_demo_started event, leads = distinct lead_id.
 */
export interface PartnerProfile { id: string; name: string; email: string; status: string }
export interface SourceFunnel { visits: number; demos_tried: number; leads: number }

export interface ProfileStore {
  list(q: string | null, limit: number): Promise<PartnerProfile[]>;
  findById(id: string): Promise<PartnerProfile | null>;
}
export interface PartnerSourceStore {
  listByProfile(profileId: string): Promise<FieldSourceRow[]>;
  /** Every partner code (referral_profile_id set), newest first, capped. */
  listAll(limit: number): Promise<FieldSourceRow[]>;
}
export interface FunnelStore {
  bySource(sourceIds: readonly string[]): Promise<Map<string, SourceFunnel>>;
}

const toProfile = (m: AlumniReferralProfile): PartnerProfile => ({ id: String(m.id), name: m.alumni_name, email: m.alumni_email, status: m.status });
const plainSource = (m: FieldLeadSource): FieldSourceRow => m.get({ plain: true }) as FieldSourceRow;

export const sequelizeProfileStore: ProfileStore = {
  async list(q, limit) {
    const like = q ? `%${q.toLowerCase().replace(/[\\%_]/g, (c) => `\\${c}`)}%` : null;
    const rows = await AlumniReferralProfile.findAll({
      where: like ? { [Op.or]: [sqlWhere(fn('LOWER', col('alumni_name')), { [Op.like]: like }), sqlWhere(fn('LOWER', col('alumni_email')), { [Op.like]: like })] } : {},
      order: [['alumni_name', 'ASC']],
      limit,
    });
    return rows.map(toProfile);
  },
  async findById(id) {
    const m = await AlumniReferralProfile.findByPk(id);
    return m ? toProfile(m) : null;
  },
};

export const sequelizePartnerSourceStore: PartnerSourceStore = {
  async listByProfile(profileId) {
    const rows = await FieldLeadSource.findAll({ where: { referral_profile_id: profileId }, order: [['created_at', 'ASC']], limit: 200 });
    return rows.map(plainSource);
  },
  async listAll(limit) {
    const rows = await FieldLeadSource.findAll({ where: { referral_profile_id: { [Op.ne]: null } }, order: [['created_at', 'DESC']], limit });
    return rows.map(plainSource);
  },
};

export const FUNNEL_SQL = `SELECT s.field_lead_source_id::text AS source_id,
  COUNT(*)::int AS visits,
  COUNT(*) FILTER (WHERE EXISTS (SELECT 1 FROM connect_events e WHERE e.session_id = s.id AND e.name = 'pack_demo_started'))::int AS demos_tried,
  COUNT(DISTINCT s.lead_id)::int AS leads
FROM connect_sessions s
WHERE s.field_lead_source_id IN (:ids) AND s.is_internal = false AND s.is_scanner = false
GROUP BY s.field_lead_source_id`;

export const sequelizeFunnelStore: FunnelStore = {
  async bySource(sourceIds) {
    const out = new Map<string, SourceFunnel>();
    if (sourceIds.length === 0) return out;
    const rows = await sequelize.query<{ source_id: string; visits: number; demos_tried: number; leads: number }>(FUNNEL_SQL, {
      replacements: { ids: [...sourceIds] }, type: QueryTypes.SELECT,
    });
    for (const r of rows) out.set(r.source_id, { visits: Number(r.visits), demos_tried: Number(r.demos_tried), leads: Number(r.leads) });
    return out;
  },
};
