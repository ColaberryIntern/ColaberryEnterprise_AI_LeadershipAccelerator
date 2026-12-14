import type { ProducerBrief, ProducerStore } from '../../producerDesk';

/**
 * An in-memory ProducerStore with the SQL store's guards (BE6.2): reads return only released briefs ('ready' or
 * 'delivered') of the asked brand, and deliver only matches a released brief of that brand. Rows in other states are
 * kept so a test can prove they are never shown or written. The Postgres tier proves the same on the real table.
 */
export type StoredBrief = Omit<ProducerBrief, 'status'> & { brand_id: string; status: 'waiting_on_ali' | 'ready' | 'delivered' | 'published' | 'cancelled'; delivered_by: string | null };

export function brief(id: string, brandId: string, status: StoredBrief['status'], over: Partial<StoredBrief> = {}): StoredBrief {
  return {
    id, brand_id: brandId, local_date: '2026-12-15', slot_key: 'pm', series_name: 'Build clips', host: 'real', format: 'short',
    script_kind: 'outline', script: 'Open on the invoice pile.', hook: 'Invoices pile up before month end', on_screen_text: ['Month end'],
    length_s_min: 30, length_s_max: 60, aspect_ratio: '9:16', next_step: 'Join the Monday build', source_links: [], due_date: '2026-12-14',
    disclosure_line: null, status, master_asset_id: null, delivered_at: null, delivered_by: null, package: null, checklist: [], youtube_url: null, ...over,
  };
}

const RELEASED = new Set(['ready', 'delivered']);
const VISIBLE = new Set(['ready', 'delivered', 'published']); // BE6.4: a published brief stays visible, read only

export function memoryProducerStore(rows: StoredBrief[]) {
  const writes: Array<{ briefId: string; assetId: string; by: string | null }> = [];
  const view = (r: StoredBrief): ProducerBrief => {
    const { brand_id: _b, delivered_by: _d, ...v } = r;
    return { ...v, status: r.status as ProducerBrief['status'] };
  };
  const store: ProducerStore = {
    async list(brandId, from, to) {
      return rows.filter((r) => r.brand_id === brandId && VISIBLE.has(r.status) && r.local_date >= from && r.local_date <= to)
        .sort((a, b) => (a.local_date + a.slot_key).localeCompare(b.local_date + b.slot_key)).map(view);
    },
    async get(brandId, briefId) {
      const r = rows.find((x) => x.id === briefId && x.brand_id === brandId && VISIBLE.has(x.status));
      return r ? view(r) : null;
    },
    async deliver(brandId, briefId, assetId, by) {
      const r = rows.find((x) => x.id === briefId && x.brand_id === brandId && RELEASED.has(x.status));
      if (!r) return false;
      Object.assign(r, { master_asset_id: assetId, status: 'delivered', delivered_by: by, delivered_at: '2026-12-12T18:00:00.000Z' });
      writes.push({ briefId, assetId, by });
      return true;
    },
  };
  return { store, rows, writes };
}
