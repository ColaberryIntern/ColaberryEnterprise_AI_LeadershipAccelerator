/**
 * What GET /api/admin/content adds to a brand-engine post (backend services/brandContent/sharedQueueView.ts): its slot's
 * time and state, what media it carries, a thumbnail when one is cheap, and its brand engine link. Absent on any other post.
 */
export interface BrandSlotSummary {
  slot_id: string;
  brand_id: string;
  scheduled_for: string;
  state: string;
  media_kind: 'carousel' | 'image' | 'video' | 'document' | 'text';
  slides: number | null;
  thumbnail_url: string | null;
  engine_url: string;
}
