import { z } from 'zod';
import { ContentPlanSlot } from '../../models';
import { listItemMedia, type ItemMediaView } from '../media/mediaAssetService';
import { checkWireContract } from '../../utils/responseContract';

/**
 * What the shared Approvals list shows about a brand-engine post (Ali, 2026-12-29: "Before I could at least see what
 * was about to be posted"): its slot's time, what media it carries, a thumbnail when one is cheap, and where it lives on
 * the brand engine page. Added to GET /api/admin/content as the optional `brand_slot` field on an item that sits on a
 * brand slot; an item on no slot carries no field, so every other caller of the list sees exactly what it saw before.
 *
 * FAILURE. The slot read propagates (the list fails as a whole, and the page says it could not load rather than showing
 * an empty queue). A media read failure does NOT: the post still waits for approval and must still be listed, so its
 * media falls back to the post's content type with no thumbnail, and the failure is logged with its error class.
 */

export const MEDIA_KINDS = ['carousel', 'image', 'video', 'document', 'text'] as const;
export type MediaKind = typeof MEDIA_KINDS[number];

export const BrandSlotSummarySchema = z.object({
  slot_id: z.string(),
  brand_id: z.string(),
  scheduled_for: z.string(),
  state: z.string(),
  media_kind: z.enum(MEDIA_KINDS),
  /** Slides of a carousel (a PDF's pages, or the number of images); null when unknown or not a carousel. */
  slides: z.number().int().nonnegative().nullable(),
  thumbnail_url: z.string().nullable(),
  engine_url: z.string(),
}).strict();
export type BrandSlotSummary = z.infer<typeof BrandSlotSummarySchema>;

type MediaRow = Pick<ItemMediaView, 'mimeType' | 'url' | 'pages' | 'position'>;
export type SummaryMediaLister = (itemId: string) => Promise<MediaRow[]>;
type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any -- model rows read by field

/** What a post carries, from its attached media, else from its content type. */
export function mediaKindOf(contentType: string, media: MediaRow[]): { kind: MediaKind; slides: number | null; thumbnail: string | null } {
  const sorted = [...media].sort((a, b) => a.position - b.position);
  const images = sorted.filter((m) => m.mimeType.startsWith('image/'));
  const pdf = sorted.find((m) => m.mimeType === 'application/pdf');
  const thumbnail = images[0]?.url ?? null;
  if (pdf) return { kind: 'carousel', slides: pdf.pages ?? null, thumbnail };
  if (images.length > 1) return { kind: 'carousel', slides: images.length, thumbnail };
  if (images.length === 1) return { kind: 'image', slides: null, thumbnail };
  if (sorted.some((m) => m.mimeType.startsWith('video/'))) return { kind: 'video', slides: null, thumbnail: null };
  if (contentType === 'carousel') return { kind: 'carousel', slides: null, thumbnail: null };
  if (contentType === 'image' || contentType === 'video' || contentType === 'document') return { kind: contentType, slides: null, thumbnail: null };
  return { kind: 'text', slides: null, thumbnail: null };
}

export const engineUrlFor = (brandId: string): string => `/admin/marketing/brand-engine?brand=${encodeURIComponent(brandId)}&tab=week`;

export async function brandSlotSummaries(
  items: Array<{ id: string; content_type: string }>,
  mediaOf: SummaryMediaLister = listItemMedia,
): Promise<Map<string, BrandSlotSummary>> {
  const out = new Map<string, BrandSlotSummary>();
  if (items.length === 0) return out;
  const slots = (await ContentPlanSlot.findAll({ where: { content_item_id: items.map((i) => i.id) } })) as unknown as Row[];
  for (const slot of slots) {
    const item = items.find((i) => i.id === slot.content_item_id);
    if (!item || out.has(item.id)) continue;
    let media: MediaRow[] = [];
    try {
      media = await mediaOf(item.id);
    } catch (err) {
      console.warn(JSON.stringify({
        timestamp: new Date().toISOString(), level: 'warn', service: 'brand_content', event: 'shared_queue_media_read_failed',
        outcome: 'partial', error_class: 'MediaReadError', context: { item_id: item.id, message: String((err as Error)?.message ?? err).slice(0, 200) },
      }));
    }
    const m = mediaKindOf(item.content_type, media);
    out.set(item.id, {
      slot_id: String(slot.id), brand_id: String(slot.brand_id), scheduled_for: new Date(slot.scheduled_for).toISOString(), state: String(slot.state),
      media_kind: m.kind, slides: m.slides, thumbnail_url: m.thumbnail, engine_url: engineUrlFor(String(slot.brand_id)),
    });
  }
  return out;
}

/** The route-boundary shape check (CLAUDE.md contract layer): logs a drift, never fails the response. */
export function checkBrandSlotContract(summaries: BrandSlotSummary[]): boolean {
  return checkWireContract('content_list_brand_slot_contract_violation', z.array(BrandSlotSummarySchema), summaries);
}
