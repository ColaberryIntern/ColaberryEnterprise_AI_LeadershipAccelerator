import api from '../utils/api';
import { uploadLibraryFile } from './libraryApi';

/**
 * The producer page (BE6.2). Backend: routes/brandContentProducerRouter.ts, mounted at
 * /api/admin/marketing/brand-content/producer. A producer sees the brand's released video briefs and attaches the
 * finished master to one; there is nothing here that approves, edits a script or publishes.
 */
const BASE = '/api/admin/marketing/brand-content/producer';

export interface ProducerBrief {
  id: string; local_date: string; slot_key: string; series_name: string; host: 'real' | 'avatar'; format: 'short' | 'long_form';
  script_kind: 'script' | 'outline'; script: string; hook: string; on_screen_text: string[]; length_s_min: number; length_s_max: number;
  aspect_ratio: string; next_step: string; source_links: string[]; due_date: string; disclosure_line: string | null;
  status: 'ready' | 'delivered'; master_asset_id: string | null; delivered_at: string | null;
}

export async function listProducerBrands(): Promise<Array<{ brand_id: string; name: string }>> {
  return (await api.get(`${BASE}/brands`)).data.brands;
}

export async function listProducerBriefs(brandId: string, week?: string): Promise<{ week_start: string; briefs: ProducerBrief[] }> {
  return (await api.get(BASE, { params: week ? { brandId, week } : { brandId } })).data;
}

export async function deliverMaster(brandId: string, briefId: string, master: { asset_id: string } | { url: string }): Promise<{ brief: ProducerBrief; already: boolean }> {
  return (await api.post(`${BASE}/${briefId}/master`, master, { params: { brandId } })).data;
}

/** Upload the MP4 through the brand library (dedup by checksum, 200 MB cap), then attach it to the brief. */
export async function uploadMaster(brandId: string, brief: ProducerBrief, file: File): Promise<{ brief: ProducerBrief; already: boolean }> {
  const { asset } = await uploadLibraryFile({ brandId, file, altText: `Master: ${brief.series_name}, ${brief.local_date}`, tags: ['video'] });
  return deliverMaster(brandId, brief.id, { asset_id: asset.id });
}
