import { FieldSourceRow, InsertResult, LeadSourceStore, NewFieldSource } from '../leadSourceStore';

/**
 * In-memory field_lead_sources store for Synapse Connect tests (SC1.2, SC1.3). Enforces the DDL's unique keys: slug and
 * code (insert reports the conflict) and one active source per created_by (activate throws if it would break it).
 */
export const REGISTRY = '99999999-9999-4999-8999-999999999999';
export const DEFAULT_ID = '00000000-0000-4000-8000-00000000d0f1';

export function memoryStore(seedDefault = true) {
  const rows: FieldSourceRow[] = [];
  let n = 0;
  const blank = { city: null, area: null, starts_on: null, ends_on: null, audience: null, primary_objective: null, secondary_objective: null, follow_up_preference: null, brand_event_id: null };
  if (seedDefault) rows.push({ ...blank, id: DEFAULT_ID, slug: 'printed-card', code: 'card', name: 'Printed business card', kind: 'standing', lead_source_id: REGISTRY, is_default: true, is_active: false, created_by: null, created_at: new Date(0) });
  const checkOneActive = (): void => {
    const by = rows.filter((r) => r.is_active).map((r) => r.created_by);
    if (new Set(by).size !== by.length) throw new Error('uq_field_lead_sources_one_active violated');
  };
  const store: LeadSourceStore & { rows: FieldSourceRow[]; inserts: number } = {
    rows,
    inserts: 0,
    async findBySlug(slug) { return rows.find((r) => r.slug === slug) || null; },
    async findByCode(code) { return rows.find((r) => r.code === code) || null; },
    async findById(id) { return rows.find((r) => r.id === id) || null; },
    async findDefault() { return rows.find((r) => r.is_default) || null; },
    async findActive(adminId) { return rows.find((r) => r.created_by === adminId && r.is_active) || null; },
    async list(limit) { return [...rows].sort((a, b) => Number(b.is_default) - Number(a.is_default) || +b.created_at - +a.created_at).slice(0, limit); },
    async insert(row: NewFieldSource): Promise<InsertResult> {
      store.inserts++;
      if (rows.some((r) => r.slug === row.slug)) return { conflict: 'slug' };
      if (rows.some((r) => r.code === row.code)) return { conflict: 'code' };
      const full: FieldSourceRow = { ...row, id: `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`, is_default: false, is_active: false, created_at: new Date(1000 + n) };
      rows.push(full);
      return { row: full };
    },
    async activate(adminId, id) {
      for (const r of rows) if (r.created_by === adminId && r.id !== id) r.is_active = false;
      const t = rows.find((r) => r.id === id && r.created_by === adminId);
      if (t) t.is_active = true;
      checkOneActive();
    },
    async deactivateAll(adminId) { for (const r of rows) if (r.created_by === adminId) r.is_active = false; },
  };
  return store;
}
