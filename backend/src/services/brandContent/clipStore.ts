import { QueryTypes, type Transaction } from 'sequelize';
import { sequelize } from '../../config/database';
import type { ClipConfidence, ClipSpec, ClipStatus, ClipWindow, ProduceStatus } from './clipRules';

/**
 * clip_suggestions I/O (BE5.3). Raw SQL so every write is one guarded statement:
 *   - insertMany: ON CONFLICT DO NOTHING on UNIQUE (source_asset_id, start_ms, end_ms), so a second suggest run,
 *     or two at once, adds nothing.
 *   - adjust and dismiss: WHERE status = 'suggested', so a decided clip is never changed under Ali.
 *   - accept: one transaction that locks the row, creates the derived media asset once, and records it. A second
 *     accept finds status 'accepted' and returns the same derived asset (idempotent, no second asset).
 *   - claimCut: FOR UPDATE SKIP LOCKED, one clip at a time, so two workers never cut the same clip.
 *
 * Failure modes: a database error propagates to the caller (the route answers 500, the worker logs and stops).
 * Not handled here: deleting a source video (archive is the only removal, and suggestions stay readable).
 */
export interface ClipRow {
  id: string;
  brand_id: string;
  source_asset_id: string;
  start_ms: number;
  end_ms: number;
  hook: string;
  problem: string;
  confidence: ClipConfidence;
  status: ClipStatus;
  derived_asset_id: string | null;
  spec: ClipSpec | null;
  produce_status: ProduceStatus | null;
  produce_error: string | null;
  produce_attempts: number;
  created_at: Date;
  updated_at: Date;
}

export interface NewClip extends ClipWindow {
  brand_id: string;
  source_asset_id: string;
  confidence: ClipConfidence;
}

/** What the clip code needs to know about a source video. */
export interface SourceFacts {
  id: string;
  tenant_id: string;
  brand_id: string;
  kind: 'file' | 'link';
  storage_key: string | null;
  source_url: string | null;
  mime_type: string;
  title: string | null;
  live_session_id: string | null;
  archived: boolean;
  is_video: boolean;
}

/** The derived asset an accepted clip becomes. */
export interface DerivedAsset {
  kind: 'file' | 'link';
  storage_key: string | null;
  source_url: string | null;
  mime_type: string;
  original_filename: string;
  alt_text: string;
  tags: string[];
  metadata: Record<string, unknown>;
}

export interface AcceptResult { row: ClipRow; already: boolean }

export interface CutPatch {
  produce_status: ProduceStatus;
  produce_error?: string | null;
}

export interface CutFile { storage_key: string; byte_size: number; duration_ms: number; sha256: string }

export interface ClipStore {
  source(brandId: string, assetId: string): Promise<SourceFacts | null>;
  listBySource(brandId: string, sourceId: string): Promise<ClipRow[]>;
  insertMany(rows: readonly NewClip[]): Promise<number>;
  get(brandId: string, id: string): Promise<ClipRow | null>;
  adjust(brandId: string, id: string, startMs: number, endMs: number): Promise<ClipRow | null>;
  dismiss(brandId: string, id: string): Promise<ClipRow | null>;
  accept(brandId: string, id: string, make: (row: ClipRow, source: SourceFacts) => { asset: DerivedAsset; spec: ClipSpec; produce: ProduceStatus },
    uploadedBy: string | null): Promise<AcceptResult | null>;
  claimCut(skip: readonly string[]): Promise<ClipRow | null>;
  saveCut(id: string, patch: CutPatch): Promise<void>;
  /** The cut exists: point the derived asset at it and clear spec_only, in one transaction with the clip row. */
  finishCut(row: ClipRow, file: CutFile): Promise<void>;
  /** Cuts left in 'cutting' by a dead worker go back to queued, or to failed after the last attempt. */
  failStaleCuts(before: Date, maxAttempts: number): Promise<number>;
}

const COLS = `id, brand_id, source_asset_id, start_ms, end_ms, hook, problem, confidence, status, derived_asset_id, spec,
  produce_status, produce_error, produce_attempts, created_at, updated_at`;

type Raw = Omit<ClipRow, 'start_ms' | 'end_ms' | 'produce_attempts'> & { start_ms: number | string; end_ms: number | string; produce_attempts: number | string };
const toRow = (r: Raw): ClipRow => ({ ...r, start_ms: Number(r.start_ms), end_ms: Number(r.end_ms), produce_attempts: Number(r.produce_attempts) });

const NO_ID = '00000000-0000-0000-0000-000000000000';

async function select<T extends object>(sql: string, replacements: Record<string, unknown>, transaction?: Transaction): Promise<T[]> {
  return sequelize.query<T>(sql, { replacements, type: QueryTypes.SELECT, transaction });
}

/** Insert the derived asset; a link that already exists for the brand is reused, never duplicated. */
async function insertDerived(t: Transaction, src: SourceFacts, a: DerivedAsset, uploadedBy: string | null): Promise<string> {
  const rows = await select<{ id: string }>(
    `INSERT INTO media_assets (id, tenant_id, brand_id, kind, storage_key, source_url, mime_type, original_filename, alt_text,
       tags, derived_from_id, uploaded_by, metadata, created_at, updated_at)
     VALUES (gen_random_uuid(), :tenant, :brand, :kind, :key, :url, :mime, :name, :alt, ARRAY[:tags]::text[], :from, :by,
       CAST(:meta AS jsonb), NOW(), NOW())
     ON CONFLICT DO NOTHING RETURNING id`,
    { tenant: src.tenant_id, brand: src.brand_id, kind: a.kind, key: a.storage_key, url: a.source_url, mime: a.mime_type,
      name: a.original_filename, alt: a.alt_text, tags: a.tags, from: src.id, by: uploadedBy, meta: JSON.stringify(a.metadata) }, t);
  if (rows[0]) return rows[0].id;
  const existing = await select<{ id: string }>(
    `SELECT id FROM media_assets WHERE brand_id = :brand AND kind = 'link' AND source_url = :url AND archived_at IS NULL LIMIT 1`,
    { brand: src.brand_id, url: a.source_url }, t);
  if (!existing[0]) throw new Error('derived asset insert conflicted with no visible row');
  return existing[0].id;
}

export const sqlClipStore: ClipStore = {
  async source(brandId, assetId) {
    const rows = await select<Omit<SourceFacts, 'archived' | 'is_video'> & { archived_at: Date | null; tags: string[] | null }>(
      `SELECT id, tenant_id, brand_id, kind, storage_key, source_url, mime_type, original_filename AS title,
         metadata->>'live_session_id' AS live_session_id, archived_at, tags
       FROM media_assets WHERE id = :assetId AND brand_id = :brandId`, { assetId, brandId });
    const r = rows[0];
    if (!r) return null;
    const { archived_at, tags, ...rest } = r;
    return { ...rest, archived: archived_at != null, is_video: (tags ?? []).includes('video') };
  },
  async listBySource(brandId, sourceId) {
    const rows = await select<Raw>(`SELECT ${COLS} FROM clip_suggestions WHERE brand_id = :brandId AND source_asset_id = :sourceId
      ORDER BY start_ms`, { brandId, sourceId });
    return rows.map(toRow);
  },
  async insertMany(rows) {
    let n = 0;
    for (const r of rows) {
      const out = await select<{ id: string }>(
        `INSERT INTO clip_suggestions (brand_id, source_asset_id, start_ms, end_ms, hook, problem, confidence)
         VALUES (:brand_id, :source_asset_id, :start_ms, :end_ms, :hook, :problem, :confidence)
         ON CONFLICT (source_asset_id, start_ms, end_ms) DO NOTHING RETURNING id`, { ...r });
      n += out.length;
    }
    return n;
  },
  async get(brandId, id) {
    const rows = await select<Raw>(`SELECT ${COLS} FROM clip_suggestions WHERE id = :id AND brand_id = :brandId`, { id, brandId });
    return rows[0] ? toRow(rows[0]) : null;
  },
  async adjust(brandId, id, startMs, endMs) {
    const rows = await select<Raw>(
      `UPDATE clip_suggestions SET start_ms = :startMs, end_ms = :endMs, updated_at = NOW()
       WHERE id = :id AND brand_id = :brandId AND status = 'suggested' RETURNING ${COLS}`, { id, brandId, startMs, endMs });
    return rows[0] ? toRow(rows[0]) : null;
  },
  async dismiss(brandId, id) {
    const rows = await select<Raw>(
      `UPDATE clip_suggestions SET status = 'dismissed', updated_at = NOW()
       WHERE id = :id AND brand_id = :brandId AND status = 'suggested' RETURNING ${COLS}`, { id, brandId });
    return rows[0] ? toRow(rows[0]) : null;
  },
  async accept(brandId, id, make, uploadedBy) {
    return sequelize.transaction(async (t) => {
      const locked = await select<Raw>(`SELECT ${COLS} FROM clip_suggestions WHERE id = :id AND brand_id = :brandId FOR UPDATE`, { id, brandId }, t);
      if (!locked[0]) return null;
      const row = toRow(locked[0]);
      if (row.status === 'accepted') return { row, already: true };
      if (row.status !== 'suggested') return { row, already: false };
      const src = await sqlClipStore.source(brandId, row.source_asset_id);
      if (!src) throw new Error('clip source missing');
      const plan = make(row, src);
      const derived = await insertDerived(t, src, plan.asset, uploadedBy);
      const updated = await select<Raw>(
        `UPDATE clip_suggestions SET status = 'accepted', derived_asset_id = :derived, spec = CAST(:spec AS jsonb),
           produce_status = :produce, updated_at = NOW() WHERE id = :id RETURNING ${COLS}`,
        { id, derived, spec: JSON.stringify(plan.spec), produce: plan.produce }, t);
      return { row: toRow(updated[0]), already: false };
    });
  },
  async claimCut(skip) {
    const rows = await select<Raw>(
      `UPDATE clip_suggestions SET produce_status = 'cutting', produce_attempts = produce_attempts + 1, updated_at = NOW()
       WHERE id = (SELECT id FROM clip_suggestions WHERE produce_status = 'queued' AND id NOT IN (:skip)
                   ORDER BY updated_at FOR UPDATE SKIP LOCKED LIMIT 1)
       RETURNING ${COLS}`, { skip: skip.length ? [...skip] : [NO_ID] });
    return rows[0] ? toRow(rows[0]) : null;
  },
  async saveCut(id, patch) {
    await sequelize.query(
      `UPDATE clip_suggestions SET produce_status = :status, produce_error = :error, updated_at = NOW() WHERE id = :id`,
      { replacements: { id, status: patch.produce_status, error: patch.produce_error ?? null } });
  },
  async finishCut(row, file) {
    await sequelize.transaction(async (t) => {
      await sequelize.query(
        `UPDATE media_assets SET kind = 'file', storage_key = :key, source_url = NULL, mime_type = 'video/mp4', byte_size = :size,
           duration_ms = :dur, metadata = jsonb_set(metadata, '{clip,spec_only}', 'false'::jsonb)
             || jsonb_build_object('cut_sha256', CAST(:sha AS text)), updated_at = NOW()
         WHERE id = :id`,
        { replacements: { id: row.derived_asset_id, key: file.storage_key, size: file.byte_size, dur: file.duration_ms, sha: file.sha256 }, transaction: t });
      await sequelize.query(
        `UPDATE clip_suggestions SET produce_status = 'cut', produce_error = NULL, updated_at = NOW() WHERE id = :id`,
        { replacements: { id: row.id }, transaction: t });
    });
  },
  async failStaleCuts(before, maxAttempts) {
    const rows = await select<{ id: string }>(
      `UPDATE clip_suggestions SET produce_status = CASE WHEN produce_attempts >= :max THEN 'failed' ELSE 'queued' END,
         produce_error = 'Stale', updated_at = NOW()
       WHERE produce_status = 'cutting' AND updated_at < :before RETURNING id`, { before, max: maxAttempts });
    return rows.length;
  },
};
