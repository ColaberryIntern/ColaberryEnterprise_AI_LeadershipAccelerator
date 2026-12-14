import api from '../utils/api';

/**
 * Brand clip suggestions and review (BE5.3). Backend: routes/brandContentClipsRouter.ts, beside the video library.
 * Suggesting asks the AI once per video (a second press returns the same clips). Accepting makes the clip a derived
 * library asset plus a clip spec; with the cutter off the clip still needs media (a person cuts it from the spec).
 */
const BASE = '/api/admin/marketing/brand-content/videos';

export interface ClipCaption { start_ms: number; end_ms: number; text: string }
export interface ClipSpec {
  version: 1; source_start: string; source_end: string; start_ms: number; end_ms: number; duration_s: number;
  hook: string; problem: string; captions: ClipCaption[]; script: string;
}
export interface Clip {
  id: string; source_id: string; start_ms: number; end_ms: number; hook: string; problem: string;
  confidence: 'normal' | 'lower'; status: 'suggested' | 'accepted' | 'dismissed'; derived_asset_id: string | null;
  produce_status: 'spec_only' | 'queued' | 'cutting' | 'cut' | 'failed' | null; produce_error: string | null;
  media: 'needs_media' | 'ready'; spec: ClipSpec | null; excerpt: string;
}

export const CLIP_MIN_S = 30;
export const CLIP_MAX_S = 90;

export async function listClips(brandId: string, videoId: string): Promise<Clip[]> {
  return (await api.get(`${BASE}/${videoId}/clips`, { params: { brandId } })).data.clips;
}
export async function suggestClips(brandId: string, videoId: string): Promise<{ clips: Clip[]; already: boolean }> {
  return (await api.post(`${BASE}/${videoId}/clips`, {}, { params: { brandId } })).data;
}
export async function adjustClip(brandId: string, clipId: string, startS: number, endS: number): Promise<Clip> {
  const body = { start_ms: Math.round(startS * 1000), end_ms: Math.round(endS * 1000) };
  return (await api.post(`${BASE}/clips/${clipId}/adjust`, body, { params: { brandId } })).data.clip;
}
export async function acceptClip(brandId: string, clipId: string): Promise<Clip> {
  return (await api.post(`${BASE}/clips/${clipId}/accept`, {}, { params: { brandId } })).data.clip;
}
export async function dismissClip(brandId: string, clipId: string): Promise<Clip> {
  return (await api.post(`${BASE}/clips/${clipId}/dismiss`, {}, { params: { brandId } })).data.clip;
}

/** "1:05" from milliseconds. */
export function clock(ms: number): string {
  const s = Math.floor(ms / 1000);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}

/** A local check before sending an adjust, mirroring the server's rule (the server still decides). */
export function adjustProblem(startS: number, endS: number, durationS: number | null): string | null {
  if (!Number.isFinite(startS) || !Number.isFinite(endS)) return 'Enter the start and end in seconds.';
  if (startS < 0 || (durationS != null && endS > durationS)) return 'The clip must stay inside the video.';
  const len = endS - startS;
  if (len < CLIP_MIN_S || len > CLIP_MAX_S) return `A clip is ${CLIP_MIN_S} to ${CLIP_MAX_S} seconds long.`;
  return null;
}

/** A preview link: the source link at the clip's window. Uploaded files have no link; the excerpt is the preview. */
export function previewUrl(url: string | null, clip: Pick<Clip, 'start_ms' | 'end_ms'>): string | null {
  return url ? `${url.split('#')[0]}#t=${clip.start_ms / 1000},${clip.end_ms / 1000}` : null;
}

/** One plain line for an accepted clip's media. */
export function mediaLine(c: Clip): { text: string; tone: 'ok' | 'wait' | 'bad' } {
  switch (c.produce_status) {
    case 'cut': return { text: 'Cut and ready to post.', tone: 'ok' };
    case 'queued': case 'cutting': return { text: 'Being cut; it is ready within 10 minutes.', tone: 'wait' };
    case 'failed': return { text: 'The cut failed. Use the clip spec to cut it by hand.', tone: 'bad' };
    default: return { text: 'Needs media: cut it from the clip spec, then upload the cut.', tone: 'wait' };
  }
}
