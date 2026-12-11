import api from '../utils/api';

/**
 * Brand engine approval queue (BE2.2). Backend: routes/brandContentQueueRouter.ts mounted by
 * routes/admin/brandContentQueueRoutes.ts. Every action carries the revision the approver saw, so a
 * post that changed in the meantime is refused (409 StaleRevision) rather than approved unseen.
 */

const BASE = '/api/admin/marketing/brand-content/queue';

export interface QueueMedia { url: string | null; mime_type: string; alt_text: string | null; position: number }
export interface QueueItem {
  id: string; status: string; revision: number; title: string | null; body: string | null; scheduled_for: string | null;
  media?: QueueMedia[];
}
export interface QueueSlot {
  id: string; local_date: string; slot_key: string; scheduled_for: string; pillar: string; format: string;
  state: string; item: QueueItem | null;
}
export interface QueueWeek { brand_id: string; week_start: string; today: string; today_slots: QueueSlot[]; week: QueueSlot[] }

export async function getWeek(brandId: string, week?: string): Promise<QueueWeek> {
  const res = await api.get(BASE, { params: week ? { brandId, week } : { brandId } });
  return res.data;
}

export async function approve(brandId: string, slotId: string, revision: number): Promise<{ slot: QueueSlot; already: boolean }> {
  const res = await api.post(`${BASE}/${slotId}/approve`, { revision }, { params: { brandId } });
  return res.data;
}

export async function edit(brandId: string, slotId: string, revision: number, body: string): Promise<{ slot: QueueSlot; invalidated: boolean; composer_url: string }> {
  const res = await api.post(`${BASE}/${slotId}/edit`, { revision, body }, { params: { brandId } });
  return res.data;
}

export async function reschedule(brandId: string, slotId: string, revision: number, scheduledFor: string): Promise<{ slot: QueueSlot }> {
  const res = await api.post(`${BASE}/${slotId}/reschedule`, { revision, scheduled_for: scheduledFor }, { params: { brandId } });
  return res.data;
}

export async function skip(brandId: string, slotId: string): Promise<{ slot: QueueSlot; already: boolean }> {
  const res = await api.post(`${BASE}/${slotId}/skip`, {}, { params: { brandId } });
  return res.data;
}
