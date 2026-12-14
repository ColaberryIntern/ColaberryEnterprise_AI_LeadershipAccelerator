/**
 * The brand's video library (BE5.1, BCE-10).
 *
 * No new table: a video is a media_assets row. A FILE is a video by its type (video/mp4, the only video
 * type media/mediaStore accepts); a LINK is a video by its "video" tag, because a link's type is always
 * text/uri-list. Tags carry three facets the drafter will later search by: "problem:<x>", "audience:<x>"
 * and "session:<x>" (a Monday recording carries "session:<YYYY-MM-DD>").
 *
 * WHAT IS REUSED, NOT REBUILT
 *   - Links: media/mediaLibraryService.createLinkAsset (URL safety, the one-link-per-brand unique index
 *     media_assets_link_unique, nothing fetched from the pasted host).
 *   - Uploads: the existing library upload, POST /api/admin/marketing/library/file. It already dedups by
 *     checksum per brand (media_assets_brand_checksum_unique), probes the MP4 for duration_ms, and refuses
 *     a file over the video cap with a sentence (mediaStore.assertAcceptable, 413 MediaTooLarge). nginx
 *     already allows 201m there, so this ticket needs no nginx change.
 *
 * IDEMPOTENT BY CONSTRUCTION. Adding a link that is already in the brand's library answers already=true
 * and merges the tags; it never creates a second row and never 409s. A bulk add of the same 10 links twice
 * creates 10, then 0. A race between two adds of one URL lands on the unique index and is read back.
 *
 * FAILURE MODES HANDLED: a bad URL in a bulk list is reported per line and the rest still go in; a
 * duplicate inside one bulk list is counted once; a tag facet that is too long is a 400 before any write.
 * NOT HANDLED HERE: transcripts (BE5.2), and fetching anything from a pasted host (never done).
 */
import { Op, QueryTypes } from 'sequelize';
import { sequelize } from '../../config/database';
import { MediaAsset } from '../../models';
import { WorkflowError } from '../content/contentWorkflowService';
import { assertSafeAssetUrl, createLinkAsset, createdAtIso, normaliseTags } from '../media/mediaLibraryService';

export const VIDEO_TAG = 'video';
export const VIDEO_MIME = 'video/mp4';
export const BULK_MAX = 100;
/** A tag is capped at 40 characters (normaliseTags); the longest prefix, "audience:", is 9. */
export const FACET_MAX = 31;
export const FACETS = ['problem', 'audience', 'session'] as const;
export type Facet = (typeof FACETS)[number];
export type FacetInput = Partial<Record<Facet, string | null | undefined>>;

export interface VideoRow {
  id: string;
  kind: 'file' | 'link';
  source_url: string | null;
  original_filename: string | null;
  mime_type: string;
  duration_ms: number | null;
  tags: string[];
  alt_text: string | null;
  metadata: Record<string, unknown>;
  created_at: string;
}

export interface VideoView {
  id: string;
  kind: 'file' | 'link';
  title: string;
  source: string;
  url: string | null;
  duration_ms: number | null;
  problem: string[];
  audience: string[];
  session: string[];
  tags: string[];
  live_session_id: string | null;
  created_at: string;
}

export interface NewLink { tenantId: string; brandId: string; url: string; title: string; tags: string[]; uploadedBy: string | null; metadata: Record<string, unknown> }
export interface Recording { session_id: string; title: string; session_date: string; recording_url: string }

export interface VideoStore {
  findLink(brandId: string, url: string): Promise<VideoRow | null>;
  /** Throws VideoLinkTaken when the one-link-per-brand index refuses it (a concurrent add won). */
  createLink(input: NewLink): Promise<VideoRow>;
  setTags(brandId: string, id: string, tags: string[]): Promise<VideoRow>;
  get(brandId: string, id: string): Promise<VideoRow | null>;
  list(brandId: string): Promise<VideoRow[]>;
  /** Weekly Live classes on or after `since` (YYYY-MM-DD) that have a recording link. */
  recordings(since: string): Promise<Recording[]>;
}

export class VideoLinkTaken extends Error {
  readonly errorClass = 'VideoLinkTaken';
}

export interface AddOutcome { video: VideoView; already: boolean }
export interface BulkOutcome { created: number; already: number; invalid: Array<{ line: number; url: string; reason: string }>; videos: VideoView[] }

/** "problem:<x>" tags from the facet input. Each value is one tag; a value over FACET_MAX is a 400 before any write. */
export function facetTags(input: FacetInput): string[] {
  const out: string[] = [];
  for (const facet of FACETS) {
    const raw = input[facet];
    if (raw == null) continue;
    const value = String(raw).trim().toLowerCase();
    if (value === '') continue;
    if (value.length > FACET_MAX) throw new WorkflowError(`A ${facet} tag is limited to ${FACET_MAX} characters.`, 400, 'TagTooLong');
    out.push(`${facet}:${value}`);
  }
  return out;
}

const mergeTags = (a: string[], b: string[]) => normaliseTags([...a, ...b]);

function sourceOf(row: VideoRow): string {
  if (row.kind === 'file') return 'upload';
  try {
    return new URL(row.source_url ?? '').hostname.replace(/^www\./, '') || 'link';
  } catch {
    return 'link';
  }
}

export function toVideoView(row: VideoRow): VideoView {
  const facet = (f: Facet) => row.tags.filter((t) => t.startsWith(`${f}:`)).map((t) => t.slice(f.length + 1));
  const sessionId = row.metadata?.live_session_id;
  return {
    id: row.id,
    kind: row.kind,
    title: row.alt_text || row.original_filename || row.source_url || 'Untitled video',
    source: sourceOf(row),
    url: row.kind === 'link' ? row.source_url : null,
    duration_ms: row.duration_ms,
    problem: facet('problem'),
    audience: facet('audience'),
    session: facet('session'),
    tags: row.tags,
    live_session_id: typeof sessionId === 'string' ? sessionId : null,
    created_at: row.created_at,
  };
}

/** A default title for a link nobody named: host and path, inside the 300-character alt-text limit. */
export function defaultTitle(url: string): string {
  try {
    const u = new URL(url);
    return `Video: ${u.hostname.replace(/^www\./, '')}${u.pathname === '/' ? '' : u.pathname}`.slice(0, 300);
  } catch {
    return 'Video link';
  }
}

export interface AddLinkInput {
  tenantId: string;
  brandId: string;
  url: string;
  title?: string | null;
  facets?: FacetInput;
  uploadedBy?: string | null;
  metadata?: Record<string, unknown>;
}

/** Add one video link, or tag the one already there. Never a second row; never a 409. */
export async function addVideoLink(store: VideoStore, input: AddLinkInput): Promise<AddOutcome> {
  const url = assertSafeAssetUrl(input.url);
  const tags = mergeTags([VIDEO_TAG], facetTags(input.facets ?? {}));
  const existing = await store.findLink(input.brandId, url);
  if (existing) return { video: toVideoView(await tagIfNeeded(store, input.brandId, existing, tags)), already: true };
  const title = String(input.title ?? '').trim() || defaultTitle(url);
  try {
    const row = await store.createLink({
      tenantId: input.tenantId, brandId: input.brandId, url, title, tags, uploadedBy: input.uploadedBy ?? null, metadata: input.metadata ?? {},
    });
    return { video: toVideoView(row), already: false };
  } catch (err) {
    if (!(err instanceof VideoLinkTaken)) throw err;
    const winner = await store.findLink(input.brandId, url);
    if (!winner) throw err;
    return { video: toVideoView(await tagIfNeeded(store, input.brandId, winner, tags)), already: true };
  }
}

async function tagIfNeeded(store: VideoStore, brandId: string, row: VideoRow, tags: string[]): Promise<VideoRow> {
  const merged = mergeTags(row.tags, tags);
  if (merged.length === row.tags.length && merged.every((t) => row.tags.includes(t))) return row;
  return store.setTags(brandId, row.id, merged);
}

/** Split a pasted block into links: one per line (commas and spaces also separate). Blank lines are skipped. */
export function splitLinks(raw: string | string[]): string[] {
  const parts = Array.isArray(raw) ? raw : String(raw ?? '').split(/[\n,\s]+/);
  return parts.map((p) => String(p ?? '').trim()).filter((p) => p !== '');
}

/** Bulk add: each line is added or reported. A duplicate inside the list counts once. */
export async function bulkAddVideoLinks(
  store: VideoStore,
  input: { tenantId: string; brandId: string; links: string | string[]; facets?: FacetInput; uploadedBy?: string | null },
): Promise<BulkOutcome> {
  const links = splitLinks(input.links);
  if (links.length === 0) throw new WorkflowError('Paste at least one link.', 400, 'LinkRequired');
  if (links.length > BULK_MAX) throw new WorkflowError(`Add up to ${BULK_MAX} links at a time.`, 400, 'TooManyLinks');
  facetTags(input.facets ?? {}); // a bad facet refuses the whole batch before any write
  const out: BulkOutcome = { created: 0, already: 0, invalid: [], videos: [] };
  const seen = new Set<string>();
  for (let i = 0; i < links.length; i += 1) {
    const url = links[i];
    if (seen.has(url)) continue;
    seen.add(url);
    try {
      const r = await addVideoLink(store, { tenantId: input.tenantId, brandId: input.brandId, url, facets: input.facets, uploadedBy: input.uploadedBy });
      if (r.already) out.already += 1; else out.created += 1;
      out.videos.push(r.video);
    } catch (err) {
      if (err instanceof WorkflowError && err.status === 400) out.invalid.push({ line: i + 1, url: url.slice(0, 200), reason: err.message });
      else throw err;
    }
  }
  return out;
}

/** Re-tag one video (file or link). Facets given replace that facet's tags; facets left out are kept. */
export async function tagVideo(store: VideoStore, brandId: string, id: string, facets: FacetInput): Promise<VideoView> {
  const row = await store.get(brandId, id);
  if (!row || !isVideo(row)) throw new WorkflowError('That video is not in this brand\'s library.', 404, 'VideoNotFound');
  const given = FACETS.filter((f) => facets[f] !== undefined);
  const kept = row.tags.filter((t) => !given.some((f) => t.startsWith(`${f}:`)));
  const tags = mergeTags(row.kind === 'link' ? [VIDEO_TAG, ...kept] : kept, facetTags(facets));
  return toVideoView(await store.setTags(brandId, id, tags));
}

export const isVideo = (row: Pick<VideoRow, 'kind' | 'mime_type' | 'tags'>) =>
  (row.kind === 'file' && row.mime_type === VIDEO_MIME) || (row.kind === 'link' && row.tags.includes(VIDEO_TAG));

export async function listVideos(store: VideoStore, brandId: string): Promise<VideoView[]> {
  return (await store.list(brandId)).filter(isVideo).map(toVideoView);
}

/** Link each Monday recording since `since` as a video tagged session:<date>. Re-running adds nothing. */
export async function linkSessionRecordings(
  store: VideoStore,
  input: { tenantId: string; brandId: string; since: string; uploadedBy?: string | null },
): Promise<{ created: number; already: number; skipped: number }> {
  const out = { created: 0, already: 0, skipped: 0 };
  for (const rec of await store.recordings(input.since)) {
    try {
      const r = await addVideoLink(store, {
        tenantId: input.tenantId, brandId: input.brandId, url: rec.recording_url,
        title: `Monday session ${rec.session_date}: ${rec.title}`.slice(0, 300),
        facets: { session: rec.session_date }, uploadedBy: input.uploadedBy ?? null, metadata: { live_session_id: rec.session_id },
      });
      if (r.already) out.already += 1; else out.created += 1;
    } catch (err) {
      if (err instanceof WorkflowError && err.status === 400) { out.skipped += 1; continue; } // a recording_url that is not http(s)
      throw err;
    }
  }
  return out;
}

// The model is underscored: the column is created_at but the attribute (and the plain object's key) is createdAt.
// Reading p.created_at gave undefined and an Invalid Date on a real database (caught by the Postgres suite), so the
// timestamp is read through media's createdAtIso, which accepts either name.
const ROW_ATTRS = ['id', 'kind', 'source_url', 'original_filename', 'mime_type', 'duration_ms', 'tags', 'alt_text', 'metadata', 'createdAt'];
export function videoRowOf(a: { get(o: { plain: true }): unknown }): VideoRow {
  const p = a.get({ plain: true }) as Record<string, unknown>;
  const created = createdAtIso(p);
  if (created === null) {
    // The list still answers; the gap is logged with a class instead of passing silently (BE5.1 grade, C5).
    console.error(JSON.stringify({ timestamp: new Date().toISOString(), level: 'error', service: 'brand_content', event: 'brand_video_created_at_unreadable', outcome: 'partial', error_class: 'ContractViolation', context: { video_id: String(p.id) } }));
  }
  return {
    id: String(p.id), kind: p.kind as 'file' | 'link', source_url: (p.source_url as string) ?? null,
    original_filename: (p.original_filename as string) ?? null, mime_type: String(p.mime_type),
    duration_ms: p.duration_ms == null ? null : Number(p.duration_ms), tags: (p.tags as string[]) ?? [],
    alt_text: (p.alt_text as string) ?? null, metadata: (p.metadata as Record<string, unknown>) ?? {},
    created_at: created ?? '',
  };
}

export const sequelizeVideoStore: VideoStore = {
  async findLink(brandId, url) {
    const a = await MediaAsset.findOne({ where: { brand_id: brandId, kind: 'link', source_url: url, archived_at: null }, attributes: ROW_ATTRS });
    return a ? videoRowOf(a) : null;
  },
  async createLink(input) {
    try {
      const a = await createLinkAsset({
        tenantId: input.tenantId, brandId: input.brandId, url: input.url, altText: input.title, tags: input.tags, uploadedBy: input.uploadedBy,
      });
      if (Object.keys(input.metadata).length) await a.update({ metadata: { ...(a.metadata ?? {}), ...input.metadata } });
      return videoRowOf(a);
    } catch (err) {
      if (err instanceof WorkflowError && err.errorClass === 'LinkAlreadySaved') throw new VideoLinkTaken(err.message);
      throw err;
    }
  },
  async setTags(brandId, id, tags) {
    const a = await MediaAsset.findOne({ where: { id, brand_id: brandId, archived_at: null } });
    if (!a) throw new WorkflowError('That video is not in this brand\'s library.', 404, 'VideoNotFound');
    await a.update({ tags });
    return videoRowOf(a);
  },
  async get(brandId, id) {
    const a = await MediaAsset.findOne({ where: { id, brand_id: brandId, archived_at: null }, attributes: ROW_ATTRS });
    return a ? videoRowOf(a) : null;
  },
  async list(brandId) {
    const rows = await MediaAsset.findAll({
      where: {
        brand_id: brandId, archived_at: null,
        [Op.or]: [{ kind: 'file', mime_type: VIDEO_MIME }, { kind: 'link', tags: { [Op.contains]: [VIDEO_TAG] } }],
      },
      attributes: ROW_ATTRS,
      order: [['createdAt', 'DESC'], ['id', 'ASC']],
      limit: 500,
    });
    return rows.map(videoRowOf);
  },
  async recordings(since) {
    // "Weekly Live class" is mondaySession.ts's rule: a live_sessions row with a Studio plan or a curriculum week.
    return sequelize.query<Recording>(
      `SELECT s.id AS session_id, s.title, s.session_date::text AS session_date, s.recording_url
         FROM live_sessions s
        WHERE s.session_date >= CAST(:since AS DATE)
          AND s.status <> 'cancelled'
          AND s.recording_url IS NOT NULL AND s.recording_url <> ''
          AND (EXISTS (SELECT 1 FROM weekly_live_plans p WHERE p.live_session_id = s.id)
               OR EXISTS (SELECT 1 FROM weekly_live_session_weeks w WHERE w.session_id = s.id))
        ORDER BY s.session_date ASC, s.id ASC
        LIMIT 200`,
      { replacements: { since }, type: QueryTypes.SELECT },
    );
  },
};
