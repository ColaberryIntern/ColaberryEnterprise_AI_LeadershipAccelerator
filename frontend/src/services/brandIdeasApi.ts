import api from '../utils/api';

/**
 * Brand engine ideas inbox (BE3.1). Backend: routes/brandContentIdeasRouter.ts, mounted beside the
 * approval queue. Every capture carries a fresh capture_id, so a double tap or a retried request is
 * one idea (the server answers already=true).
 */

const BASE = '/api/admin/marketing/brand-content/ideas';

export interface Transcription { status: 'pending' | 'done' | 'failed' | 'paused_cap'; error_class: string | null; attempts: number; updated_at: string }
export interface Idea {
  id: string; title: string; body: string; source: string; source_ref: string | null; pillar: string | null;
  state: 'new' | 'planned' | 'used' | 'dismissed'; created_at: string; transcription: Transcription | null;
  /** A note to Ali (e.g. which Monday-session inputs were missing), not an idea (BE3.2). */
  note: boolean;
}
export interface CaptureResult { idea: Idea; already: boolean }

/** A capture id per tap. Falls back to a random v4 shape where crypto.randomUUID is missing (old Safari). */
export function newCaptureId(): string {
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  if (c?.randomUUID) return c.randomUUID();
  const hex = () => Math.floor(Math.random() * 16).toString(16);
  return 'xxxxxxxx-xxxx-4xxx-8xxx-xxxxxxxxxxxx'.replace(/x/g, hex);
}

export async function listIdeas(brandId: string): Promise<Idea[]> {
  const res = await api.get(BASE, { params: { brandId } });
  return res.data.ideas;
}

export async function captureText(brandId: string, text: string, captureId: string): Promise<CaptureResult> {
  const res = await api.post(BASE, { text, capture_id: captureId }, { params: { brandId } });
  return res.data;
}

export async function captureVoice(brandId: string, file: Blob, filename: string, captureId: string): Promise<CaptureResult> {
  const form = new FormData();
  form.append('capture_id', captureId);
  form.append('audio', file, filename);
  const res = await api.post(`${BASE}/voice`, form, { headers: { 'Content-Type': 'multipart/form-data' }, params: { brandId }, timeout: 180_000 }); // without this header axios sends the form as JSON and the file is lost
  return res.data;
}

/** Mark shipped work as shareable (BE3.2): a link or id, and one line on what shipped. */
export async function markShipped(brandId: string, ref: string, description: string): Promise<CaptureResult> {
  const res = await api.post(`${BASE}/shipped`, { ref, description }, { params: { brandId } });
  return res.data;
}

export async function dismiss(brandId: string, ideaId: string): Promise<CaptureResult> {
  const res = await api.post(`${BASE}/${ideaId}/dismiss`, {}, { params: { brandId } });
  return res.data;
}

export async function retry(brandId: string, ideaId: string): Promise<{ idea: Idea }> {
  const res = await api.post(`${BASE}/${ideaId}/retry`, {}, { params: { brandId } });
  return res.data;
}
