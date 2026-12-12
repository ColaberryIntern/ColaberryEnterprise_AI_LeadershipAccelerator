import { QueryTypes } from 'sequelize';
import { sequelize } from '../../config/database';
import type { Segment, TranscriptProvider, TranscriptStatus } from './transcriptRules';

/**
 * Persistence for brand video transcripts (BE5.2): the media_transcripts table plus the two reads the worker
 * needs from neighbors (the video's file and the Monday session's time window).
 *
 * IDEMPOTENCY: one row per media asset (UNIQUE media_asset_id). insert is ON CONFLICT DO NOTHING and then
 * reads the row, so two requests for one video, or a request racing the cron, leave exactly one row.
 * claimNext moves one queued row to running with FOR UPDATE SKIP LOCKED, so two workers never take the same row.
 * requeue only changes a row that is still in a retryable state, so two retry clicks queue it once.
 *
 * FAILURE: a database error propagates to the caller (the route answers 500, the cron logs it). A run that dies
 * mid-transcript leaves its row running; failStale marks such rows failed (Stale) on the next run.
 */
export interface TranscriptRow {
  id: string;
  brand_id: string;
  media_asset_id: string;
  provider: TranscriptProvider;
  status: TranscriptStatus;
  segments: Segment[];
  text: string;
  duration_s: number | null;
  error_class: string | null;
  attempts: number;
  started_at: Date | null;
  /** BE5.3: the Zoom recording start (wall clock), so marked moments map to offsets. Null for uploads. */
  recording_started_at: Date | null;
  updated_at: Date;
}

export interface NewTranscript {
  brand_id: string;
  media_asset_id: string;
  provider: TranscriptProvider;
  status: TranscriptStatus;
  error_class: string | null;
}

export interface TranscriptPatch {
  status: TranscriptStatus;
  provider?: TranscriptProvider;
  segments?: Segment[];
  text?: string;
  duration_s?: number | null;
  error_class?: string | null;
  attempts?: number;
  recording_started_at?: Date | null;
}

/** What the worker needs to know about the video itself. */
export interface AssetFacts {
  id: string;
  brand_id: string | null;
  kind: 'file' | 'link';
  mime_type: string | null;
  storage_key: string | null;
  tags: string[];
  archived: boolean;
  live_session_id: string | null;
}

export interface SessionWindow { session_date: string; start_time: string; end_time: string | null }

export interface TranscriptStore {
  get(assetId: string): Promise<TranscriptRow | null>;
  getMany(assetIds: readonly string[]): Promise<TranscriptRow[]>;
  /** Every transcript of one brand, without the segments and text (a status list, not the words). */
  byBrand(brandId: string): Promise<TranscriptRow[]>;
  insert(row: NewTranscript): Promise<{ row: TranscriptRow; created: boolean }>;
  /**
   * Moves the oldest queued row last touched before `before`, and not in `skip`, to running. Null when none is waiting.
   * `skip` holds the rows this run already handled, so a row put back to wait is never taken twice in one run even when
   * the app clock and the database clock disagree.
   */
  claimNext(before: Date, skip: readonly string[]): Promise<TranscriptRow | null>;
  save(id: string, patch: TranscriptPatch): Promise<void>;
  /** Back to queued only from one of `from`; null when another click or the worker got there first. */
  requeue(id: string, from: readonly TranscriptStatus[], patch: Omit<TranscriptPatch, 'status'>): Promise<TranscriptRow | null>;
  failStale(startedBefore: Date): Promise<number>;
  /** Linked Monday session recordings of enabled brands that have no transcript row yet. */
  sessionVideosWithoutTranscript(limit: number): Promise<Array<{ brand_id: string; media_asset_id: string }>>;
  asset(assetId: string): Promise<AssetFacts | null>;
  sessionWindow(sessionId: string): Promise<SessionWindow | null>;
}

/** A uuid no row has, so `NOT IN (:skip)` is valid SQL when nothing is skipped yet. */
const NO_ID = '00000000-0000-0000-0000-000000000000';

const COLS = `id, brand_id, media_asset_id, provider, status, segments, text, duration_s, error_class, attempts, started_at, recording_started_at, updated_at`;

type Raw = Omit<TranscriptRow, 'duration_s' | 'segments'> & { duration_s: string | number | null; segments: Segment[] | null };
const toRow = (r: Raw): TranscriptRow => ({
  ...r,
  segments: Array.isArray(r.segments) ? r.segments : [],
  duration_s: r.duration_s == null ? null : Number(r.duration_s),
  attempts: Number(r.attempts),
});

async function select<T extends object>(sql: string, replacements: Record<string, unknown>): Promise<T[]> {
  return sequelize.query<T>(sql, { replacements, type: QueryTypes.SELECT });
}

const setClause = (patch: Omit<TranscriptPatch, 'status'>): string => [
  patch.provider !== undefined ? 'provider = :provider' : '',
  patch.segments !== undefined ? 'segments = CAST(:segments AS jsonb)' : '',
  patch.text !== undefined ? 'text = :text' : '',
  patch.duration_s !== undefined ? 'duration_s = :duration_s' : '',
  patch.error_class !== undefined ? 'error_class = :error_class' : '',
  patch.attempts !== undefined ? 'attempts = :attempts' : '',
  patch.recording_started_at !== undefined ? 'recording_started_at = :recording_started_at' : '',
].filter(Boolean).map((s) => `, ${s}`).join('');

const patchValues = (patch: Omit<TranscriptPatch, 'status'>): Record<string, unknown> => ({
  provider: patch.provider ?? null,
  segments: JSON.stringify(patch.segments ?? []),
  text: patch.text ?? '',
  duration_s: patch.duration_s ?? null,
  error_class: patch.error_class ?? null,
  attempts: patch.attempts ?? 0,
  recording_started_at: patch.recording_started_at ?? null,
});

export const sequelizeTranscriptStore: TranscriptStore = {
  async get(assetId) {
    const rows = await select<Raw>(`SELECT ${COLS} FROM media_transcripts WHERE media_asset_id = :assetId`, { assetId });
    return rows[0] ? toRow(rows[0]) : null;
  },
  async getMany(assetIds) {
    if (!assetIds.length) return [];
    const rows = await select<Raw>(`SELECT ${COLS} FROM media_transcripts WHERE media_asset_id IN (:ids)`, { ids: [...assetIds] });
    return rows.map(toRow);
  },
  async byBrand(brandId) {
    const rows = await select<Raw>(
      `SELECT id, brand_id, media_asset_id, provider, status, NULL AS segments, '' AS text, duration_s, error_class, attempts, started_at, updated_at
         FROM media_transcripts WHERE brand_id = :brandId ORDER BY updated_at DESC LIMIT 1000`,
      { brandId },
    );
    return rows.map(toRow);
  },
  async insert(row) {
    const inserted = await select<Raw>(
      `INSERT INTO media_transcripts (brand_id, media_asset_id, provider, status, error_class)
       VALUES (:brand_id, :media_asset_id, :provider, :status, :error_class)
       ON CONFLICT (media_asset_id) DO NOTHING
       RETURNING ${COLS}`,
      { ...row },
    );
    if (inserted[0]) return { row: toRow(inserted[0]), created: true };
    const existing = await this.get(row.media_asset_id);
    if (!existing) throw new Error('media_transcripts insert conflicted but no row was found');
    return { row: existing, created: false };
  },
  async claimNext(before, skip) {
    const rows = await select<Raw>(
      `UPDATE media_transcripts SET status = 'running', started_at = NOW(), updated_at = NOW()
        WHERE id = (SELECT id FROM media_transcripts WHERE status = 'queued' AND updated_at < :before AND id NOT IN (:skip)
                     ORDER BY updated_at ASC, id ASC LIMIT 1 FOR UPDATE SKIP LOCKED)
        RETURNING ${COLS}`,
      { before, skip: skip.length ? [...skip] : [NO_ID] },
    );
    return rows[0] ? toRow(rows[0]) : null;
  },
  async save(id, patch) {
    await sequelize.query(
      `UPDATE media_transcripts SET status = :status${setClause(patch)}, updated_at = NOW() WHERE id = :id`,
      { replacements: { id, status: patch.status, ...patchValues(patch) } },
    );
  },
  async requeue(id, from, patch) {
    const rows = await select<Raw>(
      `UPDATE media_transcripts SET status = 'queued'${setClause(patch)}, updated_at = NOW()
        WHERE id = :id AND status IN (:from) RETURNING ${COLS}`,
      { id, from: [...from], ...patchValues(patch) },
    );
    return rows[0] ? toRow(rows[0]) : null;
  },
  async failStale(startedBefore) {
    const rows = await select<{ id: string }>(
      `UPDATE media_transcripts SET status = 'failed', error_class = 'Stale', attempts = attempts + 1, updated_at = NOW()
        WHERE status = 'running' AND started_at < :startedBefore RETURNING id`,
      { startedBefore },
    );
    return rows.length;
  },
  async sessionVideosWithoutTranscript(limit) {
    return select<{ brand_id: string; media_asset_id: string }>(
      `SELECT a.brand_id, a.id AS media_asset_id
         FROM media_assets a
         JOIN brand_content_programs p ON p.brand_id = a.brand_id AND p.enabled = true
        WHERE a.archived_at IS NULL
          AND a.kind = 'link'
          AND a.metadata->>'live_session_id' IS NOT NULL
          AND a.tags @> ARRAY['video']::text[]
          AND NOT EXISTS (SELECT 1 FROM media_transcripts t WHERE t.media_asset_id = a.id)
        ORDER BY a.created_at ASC
        LIMIT :limit`,
      { limit },
    );
  },
  async asset(assetId) {
    const rows = await select<{
      id: string; brand_id: string | null; kind: 'file' | 'link'; mime_type: string | null; storage_key: string | null;
      tags: string[] | null; archived_at: Date | null; metadata: Record<string, unknown> | null;
    }>(
      `SELECT id, brand_id, kind, mime_type, storage_key, tags, archived_at, metadata FROM media_assets WHERE id = :assetId`,
      { assetId },
    );
    const r = rows[0];
    if (!r) return null;
    const sessionId = r.metadata?.live_session_id;
    return {
      id: r.id, brand_id: r.brand_id, kind: r.kind, mime_type: r.mime_type, storage_key: r.storage_key,
      tags: Array.isArray(r.tags) ? r.tags : [], archived: r.archived_at != null,
      live_session_id: typeof sessionId === 'string' ? sessionId : null,
    };
  },
  async sessionWindow(sessionId) {
    const rows = await select<SessionWindow>(
      `SELECT session_date::text AS session_date, start_time::text AS start_time, end_time::text AS end_time
         FROM live_sessions WHERE id = :sessionId`,
      { sessionId },
    );
    return rows[0] ?? null;
  },
};
