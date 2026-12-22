import api from '../utils/api';

/**
 * Results (BE7.3): clicks, sign-ups and booked calls per post and video, and the networks' own numbers.
 * Backend: routes/brandContentResultsRouter.ts. Counts only: no names and no row ids come back.
 */

const BASE = '/api/admin/marketing/brand-content/results';

/** The server's cap (IMPORT_MAX_BYTES). Checked here first so a wrong file is refused at once. */
export const IMPORT_MAX_BYTES = 900 * 1024;

export type NumberKey = 'impressions' | 'engagements' | 'reactions' | 'comments' | 'shares' | 'clicks' | 'views' | 'watch_minutes' | 'subscribers_gained';
export interface NetworkNumbers extends Record<NumberKey, number | null> { source: 'api' | 'import' | 'manual'; captured_on: string; period_days: number }
export interface Line { clicks: number; sign_ups: number; booked: number }
export interface ResultRow extends Line {
  kind: 'post' | 'video'; id: string; title: string; url: string | null; published_at: string;
  pillar: string | null; format: string | null; first_for: number; numbers: NetworkNumbers | null;
  /** Release 5: the post's kind tag, or null. */
  post_kind: string | null;
}
export interface Choice { key: string; label: string }
/** The values a tag may take for this brand, from the server (postKinds.tagChoices). */
export interface TagChoices { post_kinds: Choice[]; pillars: Choice[]; formats: Choice[] }
export interface Results { rows: ResultRow[]; profile: Line; direct: Line; gone: Line; totals: Line; tag_choices: TagChoices }
export interface PostTags { post_kind: string | null; pillar: string | null; format: string | null }
export interface UnmatchedRow { ref: string; url: string; published_on: string | null; reason: string }
export interface ImportResult {
  saved: number; created: number; updated: number; captured_on: string; period_days: number;
  unmatched: UnmatchedRow[]; unreadable: Array<{ url: string; reason: string }>;
}

export async function getResults(brandId: string): Promise<Results> {
  return (await api.get(BASE, { params: { brandId } })).data;
}

/** `picked`: LinkedIn's id for a row, to the post Ali says it is. The same file is sent again with it. */
export async function importFile(brandId: string, file: File, picked: Record<string, string> = {}): Promise<ImportResult> {
  const form = new FormData();
  form.append('picked', JSON.stringify(picked));
  form.append('file', file);
  return (await api.post(`${BASE}/import`, form, { headers: { 'Content-Type': 'multipart/form-data' }, params: { brandId } })).data; // without this header axios sends the form as JSON and the file is lost
}

export async function saveNumbers(brandId: string, row: Pick<ResultRow, 'kind' | 'id'>, numbers: Partial<Record<NumberKey, number>>): Promise<{ created: boolean }> {
  return (await api.post(`${BASE}/manual`, { kind: row.kind, id: row.id, numbers }, { params: { brandId } })).data;
}

/** Release 5: set one or more tags on a live post. null clears a tag. Only the keys sent change. */
export async function saveTags(brandId: string, postId: string, tags: Partial<PostTags>): Promise<PostTags> {
  return (await api.patch(`${BASE}/posts/${encodeURIComponent(postId)}/tags`, tags, { params: { brandId } })).data;
}

/** What can be typed for each kind, as the server allows it (MANUAL_KEYS). */
export const TYPED: Record<ResultRow['kind'], Array<[NumberKey, string]>> = {
  post: [['impressions', 'Impressions'], ['reactions', 'Reactions'], ['comments', 'Comments'], ['shares', 'Reposts'], ['clicks', 'Link clicks']],
  video: [['views', 'Views'], ['watch_minutes', 'Minutes watched'], ['subscribers_gained', 'Subscribers gained'], ['comments', 'Comments']],
};

const WORDS: Array<[NumberKey, string]> = [
  ['impressions', 'impressions'], ['views', 'views'], ['engagements', 'engagements'], ['reactions', 'reactions'], ['comments', 'comments'],
  ['shares', 'reposts'], ['clicks', 'link clicks'], ['watch_minutes', 'minutes watched'], ['subscribers_gained', 'subscribers gained'],
];

/** "2026-12-14" as "Dec 14", with no time zone in the way. */
export function dayLabel(day: string): string {
  const d = new Date(`${day.slice(0, 10)}T12:00:00Z`);
  return Number.isNaN(d.getTime()) ? day : d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
}

/** The networks' numbers in one plain line, with where they came from and what they cover. A missing number is left out, never shown as 0. */
export function numbersLine(n: NetworkNumbers | null, kind: ResultRow['kind']): string {
  const network = kind === 'post' ? 'LinkedIn' : 'YouTube';
  if (!n) return `No ${network} numbers yet.`;
  const parts = WORDS.filter(([k]) => n[k] !== null).map(([k, w]) => `${(n[k] as number).toLocaleString('en-US')} ${w}`);
  const span = n.period_days === 0 ? `total to ${dayLabel(n.captured_on)}` : `${n.period_days} day${n.period_days === 1 ? '' : 's'} to ${dayLabel(n.captured_on)}`;
  return `${network}, ${span} (${n.source === 'manual' ? 'typed in' : n.source === 'import' ? 'from the file' : 'from the network'}): ${parts.join(', ') || 'nothing given'}.`;
}

/** Plain words for a refused file, or null when it may be sent. */
export function exportProblem(file: { name: string; size: number }): string | null {
  if (!/\.(xlsx|csv)$/i.test(file.name)) return 'Choose the .xlsx or .csv file LinkedIn exported.';
  if (file.size === 0) return 'The file is empty.';
  if (file.size > IMPORT_MAX_BYTES) return 'That file is too large to be a LinkedIn export.';
  return null;
}
