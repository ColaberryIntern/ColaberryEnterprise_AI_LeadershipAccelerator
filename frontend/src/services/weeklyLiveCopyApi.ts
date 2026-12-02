import api from '../utils/api';

/** Post copy check (WL9.1): content rules and platform limits on a title, description and tags. Full administrators only. Stores nothing. */
export type CopyPlatform = 'youtube' | 'tiktok' | 'instagram' | 'linkedin';
export interface CopyProblem { field: 'title' | 'description' | 'tags'; rule: string; match: string; message: string }
export interface CopyCheckResult { ok: boolean; platform: CopyPlatform; problems: CopyProblem[] }
export interface CopyCheckRequest { platform: CopyPlatform; title?: string; description?: string; tags?: string[] }

export async function checkPostCopy(req: CopyCheckRequest): Promise<CopyCheckResult> {
  return (await api.post('/api/admin/live/copy-check', req)).data;
}
