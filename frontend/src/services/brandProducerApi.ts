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
  status: 'ready' | 'delivered' | 'published'; master_asset_id: string | null; delivered_at: string | null;
  /** BE6.3/BE6.4: the YouTube package, its upload checklist and, once recorded, the published video. */
  package: { title: string; description: string; tags: string[]; playlist: string | null } | null;
  checklist: ChecklistStep[]; youtube_url: string | null;
}
export interface ChecklistStep { step: string; value: string | null }
export interface YoutubeChannel { handle: string; channel_url: string }

/** BE6.3: what happened after the master was saved: the YouTube package and the native LinkedIn post. */
export interface CrossPostResult {
  linkedin: 'attached' | 'already_attached' | 'no_post' | 'not_editable' | 'link_master' | 'no_master' | 'error';
  note: string | null; title: string | null; package_ok: boolean; problems: string[];
}
export interface DeliverResult { brief: ProducerBrief; already: boolean; cross_post?: CrossPostResult | null }

/** One sentence for the producer about the cross-post, or null when there is nothing to say. */
export function crossPostSentence(cp: CrossPostResult | null | undefined): string | null {
  if (!cp) return null;
  const parts: string[] = [];
  if (cp.linkedin === 'attached' || cp.linkedin === 'already_attached') parts.push('It is on the LinkedIn post too.');
  else if (cp.note) parts.push(cp.note);
  if (cp.linkedin !== 'error') parts.push(cp.package_ok ? 'The YouTube package is ready.' : `The YouTube package needs a fix: ${cp.problems[0] ?? 'check it'}`);
  return parts.join(' ');
}

export async function listProducerBrands(): Promise<Array<{ brand_id: string; name: string }>> {
  return (await api.get(`${BASE}/brands`)).data.brands;
}

export async function listProducerBriefs(brandId: string, week?: string): Promise<{ week_start: string; briefs: ProducerBrief[] }> {
  return (await api.get(BASE, { params: week ? { brandId, week } : { brandId } })).data;
}

export async function deliverMaster(brandId: string, briefId: string, master: { asset_id: string } | { url: string }): Promise<DeliverResult> {
  return (await api.post(`${BASE}/${briefId}/master`, master, { params: { brandId } })).data;
}

/** Upload the MP4 through the brand library (dedup by checksum, 200 MB cap), then attach it to the brief. */
export async function uploadMaster(brandId: string, brief: ProducerBrief, file: File): Promise<DeliverResult> {
  const { asset } = await uploadLibraryFile({ brandId, file, altText: `Master: ${brief.series_name}, ${brief.local_date}`, tags: ['video'] });
  return deliverMaster(brandId, brief.id, { asset_id: asset.id });
}

/** BE6.4: the brand's YouTube channel. Anyone on the page reads it; only the approver sets it (403 otherwise). */
export async function getYoutubeChannel(brandId: string): Promise<YoutubeChannel | null> {
  return (await api.get(`${BASE}/channel`, { params: { brandId } })).data.channel;
}
export async function setYoutubeChannel(brandId: string, url: string): Promise<YoutubeChannel> {
  return (await api.put(`${BASE}/channel`, { url }, { params: { brandId } })).data.channel;
}

/** BE6.4: paste the published video back. The server checks it is a public video on the brand's channel. */
export async function recordYoutubeUrl(brandId: string, briefId: string, url: string): Promise<{ brief_id: string; youtube_url: string; youtube_video_id: string; already: boolean }> {
  return (await api.post(`${BASE}/${briefId}/youtube`, { url }, { params: { brandId } })).data;
}
