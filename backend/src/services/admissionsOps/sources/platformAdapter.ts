/**
 * app.colaberry, read live from this platform's own database (AO3.2, M0 Q4 default). READ ONLY: only findAll and
 * findByPk are called, never create, update or destroy (a test asserts it).
 *
 * Matching: email exactly (case-insensitive, no wildcards: lower(email) = lower(input), never LIKE/ILIKE, so '%' or '_'
 * in an input cannot widen the match); phone by its last ten digits; or the enrollment id. Never MATCHED by name; the
 * search box (AO4.1) may LIST people by name, with wildcards escaped, and a person picks.
 * This system answers ACADEMIC status only. Money is PaySimple's, contracts TFC's, placement is not recorded here yet:
 * nothing is derived from another status.
 */
import { Op, col, fn, where as sqlWhere } from 'sequelize';
import { sequelize } from '../../../config/database';
import Enrollment from '../../../models/Enrollment';
import { likeContains } from '../students/searchQuery';
import { SourceError, type PersonQuery, type SourceAdapter, type SourceEvent, type SourcePersonRef, type StatusFact } from './sourceTypes';

const ATTRS = ['id', 'email', 'phone', 'full_name', 'status', 'cohort_id', 'enrollment_type', 'portal_enabled', 'paysimple_customer_id', 'enrolled_at', 'created_at'];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ACADEMIC: Record<string, string> = { active: 'Active', completed: 'Completed', withdrawn: 'Withdrawn', suspended: 'Suspended' };

type Row = { get(k: string): unknown };
const s = (r: Row, k: string): string | null => { const v = r.get(k); return v === null || v === undefined ? null : String(v); };

function toRef(r: Row): SourcePersonRef {
  return { system: 'app_colaberry', system_id: s(r, 'id')!, email: s(r, 'email'), phone: s(r, 'phone'), display_name: s(r, 'full_name') ?? '' };
}

async function find(q: PersonQuery): Promise<Row[]> {
  if ('email' in q) {
    const email = q.email.trim().toLowerCase();
    if (!email.includes('@')) return [];
    return Enrollment.findAll({ where: sqlWhere(fn('lower', col('email')), email), attributes: ATTRS, limit: 10 }) as unknown as Row[];
  }
  if ('phone' in q) {
    const last10 = q.phone.replace(/\D/g, '').slice(-10);
    if (last10.length < 10) return [];
    return Enrollment.findAll({ where: sqlWhere(fn('right', fn('regexp_replace', col('phone'), '\\D', '', 'g'), 10), last10), attributes: ATTRS, limit: 10 }) as unknown as Row[];
  }
  if (!UUID.test(q.systemId)) return [];
  const one = await Enrollment.findByPk(q.systemId, { attributes: ATTRS });
  return one ? [one as unknown as Row] : [];
}

async function byId(id: string): Promise<Row | null> {
  if (!UUID.test(id)) return null;
  return (await Enrollment.findByPk(id, { attributes: ATTRS })) as unknown as Row | null;
}

export const platformAdapter: SourceAdapter = {
  id: 'app_colaberry', name: 'app.colaberry', recordFor: 'Registration, enrollment and academic progress', connection: 'live',
  async health() {
    try {
      await sequelize.query('SELECT 1');
      return { status: 'ok', error_class: null };
    } catch (err) {
      throw new SourceError('UpstreamUnavailable', `platform database: ${String((err as Error)?.message ?? err).slice(0, 120)}`, 'app_colaberry');
    }
  },
  async lastSyncedAt() { return new Date(); }, // read live at request time
  async findPerson(q) { return (await find(q)).map(toRef); },
  async statusFacts(id): Promise<StatusFact[]> {
    const r = await byId(id);
    if (!r) return [];
    const status = s(r, 'status');
    if (!status) return [];
    const activated = r.get('portal_enabled') === true ? 'Portal access on' : r.get('portal_enabled') === false ? 'Portal access off (not activated)' : null;
    const detail = [s(r, 'enrollment_type') === 'explorer' ? 'Explorer (not enrolled)' : null, s(r, 'cohort_id') ? 'In a cohort' : 'No cohort assigned', activated]
      .filter(Boolean).join('; ');
    // The platform keeps no status-change time, so as_of is the read time (sourceTypes.ts says when that is allowed).
    return [{ system: 'app_colaberry', kind: 'academic', value: ACADEMIC[status] ?? status, detail, as_of: new Date().toISOString() }];
  },
  /** The PaySimple customer id stored on the enrollment: an ID link, the strongest kind. */
  async linkedIds(id) {
    const r = await byId(id);
    const ps = r ? s(r, 'paysimple_customer_id') : null;
    return ps && /^\d{1,12}$/.test(ps) ? { paysimple: ps } : {};
  },
  /** Other enrollments with exactly this name (case-insensitive). For the possible-duplicates queue ONLY. */
  async sameName(id) {
    const r = await byId(id);
    const name = r ? (s(r, 'full_name') ?? '').trim().toLowerCase() : '';
    if (name.length < 3) return [];
    const rows = (await Enrollment.findAll({ where: sqlWhere(fn('lower', fn('btrim', col('full_name'))), name), attributes: ATTRS, limit: 10 })) as unknown as Row[];
    return rows.filter((x) => s(x, 'id') !== id).map(toRef);
  },
  /** Name contains the text (case-insensitive), as a bound parameter with %, _ and \ escaped. Search box only. */
  async searchName(name) {
    const pattern = likeContains(name);
    if (!pattern) return [];
    const rows = (await Enrollment.findAll({ where: sqlWhere(fn('lower', col('full_name')), { [Op.like]: pattern }), attributes: ATTRS, limit: 25 })) as unknown as Row[];
    return rows.map(toRef);
  },
  async history(id): Promise<SourceEvent[]> {
    const r = await byId(id);
    const at = r ? (r.get('enrolled_at') ?? r.get('created_at')) : null;
    return at ? [{ system: 'app_colaberry', at: new Date(at as string).toISOString(), kind: 'enrollment', summary: 'Enrolled', ref: null }] : [];
  },
};
