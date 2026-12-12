import api from '../utils/api';
import { uploadLibraryFile } from './libraryApi';

/**
 * Brand video library (BE5.1). Backend: routes/brandContentVideosRouter.ts, mounted beside the ideas inbox.
 * Uploads go through the existing library upload (POST /api/admin/marketing/library/file): it dedups by
 * checksum and refuses a video over the cap with a sentence; the video then shows up in the list by its type.
 */

const BASE = '/api/admin/marketing/brand-content/videos';

/** The server's video cap (backend media/mediaStore MAX_VIDEO_BYTES). Checked here first so a 300 MB file is not sent. */
export const MAX_VIDEO_BYTES = 200 * 1024 * 1024;
export const BULK_MAX = 100;
export const FACET_MAX = 31;

export interface Video {
  id: string; kind: 'file' | 'link'; title: string; source: string; url: string | null; duration_ms: number | null;
  problem: string[]; audience: string[]; session: string[]; tags: string[]; live_session_id: string | null; created_at: string;
}
export interface Facets { problem?: string; audience?: string; session?: string }
export interface BulkResult { created: number; already: number; invalid: Array<{ line: number; url: string; reason: string }>; videos: Video[] }

const clean = (f: Facets) => Object.fromEntries(Object.entries(f).filter(([, v]) => typeof v === 'string' && v.trim() !== '').map(([k, v]) => [k, (v as string).trim()]));

export async function listVideos(brandId: string): Promise<Video[]> {
  const res = await api.get(BASE, { params: { brandId } });
  return res.data.videos;
}

export async function addLinks(brandId: string, links: string, facets: Facets): Promise<BulkResult> {
  const res = await api.post(`${BASE}/bulk`, { links, ...clean(facets) }, { params: { brandId } });
  return res.data;
}

export async function linkRecordings(brandId: string): Promise<{ created: number; already: number; skipped: number }> {
  const res = await api.post(`${BASE}/recordings`, {}, { params: { brandId } });
  return res.data;
}

/** Plain words for a refused file, or null when it may be sent. */
export function fileProblem(file: { size: number; type: string }): string | null {
  if (file.type !== 'video/mp4') return 'Only MP4 videos can be uploaded. Export it as MP4 (H.264), or paste a link instead.';
  if (file.size > MAX_VIDEO_BYTES) {
    return `That video is ${(file.size / 1024 / 1024).toFixed(1)} MB; the limit is ${MAX_VIDEO_BYTES / 1024 / 1024} MB. Paste a link to it instead.`;
  }
  if (file.size === 0) return 'The file is empty.';
  return null;
}

export function facetTagList(f: Facets): string[] {
  return Object.entries(clean(f)).map(([k, v]) => `${k}:${String(v).toLowerCase()}`);
}

export async function uploadVideo(brandId: string, file: File, title: string, facets: Facets): Promise<{ reused: boolean }> {
  const out = await uploadLibraryFile({ brandId, file, altText: title, tags: facetTagList(facets) });
  return { reused: out.reused };
}

/** "1:34" from milliseconds; "" when unknown. */
export function duration(ms: number | null): string {
  if (ms == null || ms < 0) return '';
  const s = Math.round(ms / 1000);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = String(s % 60).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`;
}
