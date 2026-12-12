import { buildSeedPlan } from '../../brandContentSeedPlan';
import type { ProgramView } from '../../programStore';
import type { ShortCRef, SlotSource } from '../../videoBriefBuild';
import { slotKeyOf, type BriefStore, type BriefView } from '../../videoBriefStore';

/**
 * An in-memory BriefStore that keeps the SQL store's guards (BE6.1): the insert does nothing on an existing
 * (brand, date, slot) key, approve and edit only match the state and hash the SQL names, and every write is checked
 * against the table's CHECK (a released avatar brief must hold the script it was approved with). The Postgres tier
 * (videoBriefs.integration.test.ts) proves the same guards on the real table.
 */
export const BRAND = '11111111-1111-4111-8111-111111111111';
export const TENANT = '22222222-2222-4222-8222-222222222222';

export function seedProgram(fields: Record<string, unknown> = {}): ProgramView {
  const p = buildSeedPlan().program;
  return {
    id: '33333333-3333-4333-8333-333333333333', tenant_id: TENANT, brand_id: BRAND,
    fields: { ...p, approver_admin_id: null, channel_account_id: null, landing_page_id: null, enabled: true, ...fields },
    updated_at: '2026-12-01T00:00:00.000Z',
  };
}

export const SHORT_C: ShortCRef = {
  session_id: 'sess-1', session_date: '2026-12-14', title: 'Agents learned to book the meeting',
  ending: 'Still scheduling by hand? Come build the agent with us on Monday.',
  stories: [
    { label: 'A model that plans a week of work', kind: 'revolutionary', url: 'https://example.test/v1' },
    { label: 'Spreadsheets that fill themselves', kind: 'informational', url: 'https://example.test/v2' },
    { label: 'Voice agents answer the front desk', kind: 'exciting', url: null },
  ],
};

export interface MemoryBriefStore extends BriefStore {
  rows: Map<string, BriefView & { tenant_id: string; script_approved_hash: string | null }>;
  sources: Map<string, SlotSource>;
  shortCRef: ShortCRef | null;
  shortCCalls: Array<[string, string]>;
}

export function memoryBriefStore(): MemoryBriefStore {
  const rows: MemoryBriefStore['rows'] = new Map();
  let seq = 0;
  // Checked BEFORE a row is written, as Postgres rolls a failing statement back. Same rule as the table's NULL-safe CHECK.
  const check = (r: { host: string; status: string; script_hash: string; script_approved_hash: string | null }) => {
    if (r.host === 'avatar' && !['waiting_on_ali', 'cancelled'].includes(r.status) && !(r.script_approved_hash !== null && r.script_approved_hash === r.script_hash)) {
      throw Object.assign(new Error('violates check constraint ck_video_briefs_avatar_release'), { name: 'SequelizeDatabaseError' });
    }
  };
  const view = (r: MemoryBriefStore['rows'] extends Map<string, infer V> ? V : never): BriefView => {
    const { tenant_id: _t, script_approved_hash: h, ...v } = r;
    return { ...v, script_approved: !!h && h === r.script_hash };
  };
  const store: MemoryBriefStore = {
    rows, sources: new Map(), shortCRef: null, shortCCalls: [],
    async slotSources(_brandId, dates) {
      return new Map([...store.sources].filter(([k]) => dates.includes(k.split('|')[0])));
    },
    async shortC(from, to) { store.shortCCalls.push([from, to]); return store.shortCRef && store.shortCRef.session_date >= from && store.shortCRef.session_date <= to ? store.shortCRef : null; },
    async insert(tenantId, brandId, b) {
      if ([...rows.values()].some((r) => r.brand_id === brandId && r.local_date === b.local_date && r.slot_key === b.slot_key)) return null;
      seq += 1;
      const id = `00000000-0000-4000-8000-${String(seq).padStart(12, '0')}`;
      const row = { ...b, id, brand_id: brandId, tenant_id: tenantId, script_approved_hash: null, script_approved: false, script_approved_at: null };
      check(row);
      rows.set(id, row);
      return id;
    },
    async list(brandId, from, to) {
      return [...rows.values()].filter((r) => r.brand_id === brandId && r.local_date >= from && r.local_date <= to)
        .sort((a, b) => a.local_date.localeCompare(b.local_date) || a.slot_key.localeCompare(b.slot_key)).map(view);
    },
    async get(brandId, briefId) { const r = rows.get(briefId); return r && r.brand_id === brandId ? view(r) : null; },
    async approve(brandId, briefId, seenHash) {
      const r = rows.get(briefId);
      if (!r || r.brand_id !== brandId || r.host !== 'avatar' || r.status !== 'waiting_on_ali' || r.script_hash !== seenHash || r.blocked_topics.length) return false;
      const next = { status: 'ready' as const, script_approved_hash: r.script_hash, script_approved_at: '2026-12-12T20:00:00.000Z' };
      check({ ...r, ...next });
      Object.assign(r, next);
      return true;
    },
    async edit(brandId, briefId, seenHash, next) {
      const r = rows.get(briefId);
      if (!r || r.brand_id !== brandId || r.script_hash !== seenHash || !['waiting_on_ali', 'ready'].includes(r.status)) return false;
      const after = { ...next, status: r.host === 'avatar' ? 'waiting_on_ali' as const : r.status, script_approved_hash: null, script_approved_at: null };
      check({ ...r, ...after });
      Object.assign(r, after);
      return true;
    },
    async waitingScripts(brandId, from) {
      return [...rows.values()].filter((r) => r.brand_id === brandId && r.host === 'avatar' && r.status === 'waiting_on_ali' && r.local_date >= from).map(view);
    },
  };
  return store;
}

/** A planned clip slot's source: an idea plus the framing the drafter stored. */
export function clipSource(slotId: string, problem: string): SlotSource {
  return {
    slot_id: slotId,
    idea: { title: problem, body: 'From the Monday build.', source: 'monday_session', source_ref: 'sess-1:clip:1' },
    framing: { business_problem: problem, who_has_it: 'Operations leads', agent_does: 'Reads every invoice and flags the odd ones', person_keeps: 'The call on what gets paid' },
  };
}

export { slotKeyOf };
