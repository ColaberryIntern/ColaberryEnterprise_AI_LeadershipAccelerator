import { QueryTypes } from 'sequelize';
import { NO_METRICS, type Metrics } from './linkedInExport';

/**
 * The database side of performance.ts and results.ts (BE7.3). Loaded on first use, so importing a rule opens no database.
 */
const db = async () => (await import('../../config/database')).sequelize;

export type SnapshotSource = 'api' | 'import' | 'manual';
/** What a number belongs to: a LinkedIn post (a content item) or a YouTube video (its brief). */
export interface Subject { kind: 'post' | 'video'; id: string }
export interface Numbers extends Metrics { views: number | null; watch_minutes: number | null; subscribers_gained: number | null }
export const NO_NUMBERS: Numbers = { ...NO_METRICS, views: null, watch_minutes: null, subscribers_gained: null };
export const NUMBER_KEYS = Object.keys(NO_NUMBERS) as Array<keyof Numbers>;

export interface SnapshotWrite {
  brandId: string; subject: Subject; source: SnapshotSource; capturedOn: string; periodDays: number;
  numbers: Numbers; externalRef: string | null; enteredBy: string | null;
}
export interface Snapshot { id: string; subject: Subject; source: SnapshotSource; captured_on: string; period_days: number; numbers: Numbers }

/** A post of the brand that went live on LinkedIn, or one of its videos that went live on YouTube. */
export interface Published {
  subject: Subject; title: string; url: string | null; external_id: string | null; published_at: string; pillar: string | null; format: string | null;
  /**
   * Release 5 (W1). post_kind is the post's tag (brand_content_post_tags); pillar and format above prefer the tag over the
   * plan slot's. source is where the post's idea came from (the slot's idea's metadata.idea.source), 'composer' for a post
   * sent without a slot, null when a slot has no idea. Optional so older callers and fakes need not set them.
   */
  post_kind?: string | null;
  source?: string | null;
  /** Release 5 (W4): the grid position (`<day>.<slot_key>`, e.g. "thu.pm") of the plan slot it went out in, or null. */
  slot?: string | null;
}

export interface PerformanceStore {
  published(brandId: string): Promise<Published[]>;
  /** Post ids Ali matched to a post before: LinkedIn's own id for it, and which post it is. */
  knownRefs(brandId: string): Promise<Array<{ ref: string; itemId: string }>>;
  /** Writes one snapshot. The same subject, source, day and length again updates the row and leaves what was not given. */
  save(rows: SnapshotWrite[]): Promise<{ created: number; updated: number }>;
  snapshots(brandId: string): Promise<Snapshot[]>;
}

const day = (v: unknown): string => (v instanceof Date ? v.toISOString() : String(v)).slice(0, 10);
const num = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));

const COLUMNS = NUMBER_KEYS.join(', ');

export const sequelizePerformanceStore: PerformanceStore = {
  async published(brandId) {
    const rows = await (await db()).query<{ kind: 'post' | 'video'; id: string; title: string | null; url: string | null; external_id: string | null; published_at: Date | string; pillar: string | null; format: string | null; post_kind: string | null; source: string | null; slot: string | null }>(
      `SELECT * FROM (
         SELECT DISTINCT ON (ci.id) 'post' AS kind, ci.id::text AS id, ci.title, ep.permalink AS url, ep.external_id, ep.published_at,
                COALESCE(t.pillar, s.pillar) AS pillar, COALESCE(t.format, s.format) AS format, t.post_kind,
                CASE WHEN s.id IS NULL THEN 'composer' ELSE idea.metadata->'idea'->>'source' END AS source,
                CASE WHEN s.id IS NULL THEN NULL ELSE lower(to_char(s.local_date, 'Dy')) || '.' || s.slot_key END AS slot
           FROM external_publications ep
           JOIN content_items ci ON ci.id = ep.content_item_id
           LEFT JOIN content_plan_slots s ON s.content_item_id = ci.id
           LEFT JOIN content_items idea ON idea.id = s.idea_item_id
           LEFT JOIN brand_content_post_tags t ON t.content_item_id = ci.id
          WHERE ci.brand_id = :brandId AND ep.provider LIKE 'linkedin%' AND ep.current_status = 'live' AND ep.published_at IS NOT NULL
          ORDER BY ci.id, ep.published_at
       ) p
       UNION ALL
       SELECT 'video' AS kind, b.id::text AS id, b.series_name || ': ' || b.hook AS title, b.youtube_url AS url, b.youtube_video_id AS external_id,
              b.youtube_published_at AS published_at, s.pillar, b.format, NULL::text AS post_kind, NULL::text AS source, NULL::text AS slot
         FROM video_briefs b LEFT JOIN content_plan_slots s ON s.id = b.slot_id
        WHERE b.brand_id = :brandId AND b.status = 'published' AND b.youtube_published_at IS NOT NULL
        ORDER BY published_at DESC, id`,
      { replacements: { brandId }, type: QueryTypes.SELECT },
    );
    return rows.map((r) => ({
      subject: { kind: r.kind, id: r.id }, title: (r.title ?? '').trim() || (r.kind === 'post' ? 'Post' : 'Video'), url: r.url, external_id: r.external_id,
      published_at: new Date(r.published_at).toISOString(), pillar: r.pillar, format: r.format, post_kind: r.post_kind ?? null, source: r.source ?? null, slot: r.slot ?? null,
    }));
  },

  async knownRefs(brandId) {
    return (await db()).query<{ ref: string; itemId: string }>(
      `SELECT DISTINCT external_ref AS ref, content_item_id::text AS "itemId" FROM content_performance_snapshots
        WHERE brand_id = :brandId AND source = 'import' AND external_ref IS NOT NULL AND content_item_id IS NOT NULL`,
      { replacements: { brandId }, type: QueryTypes.SELECT },
    );
  },

  async save(rows) {
    let created = 0;
    // All or nothing: a file that fails halfway leaves no half-imported week behind.
    await (await db()).transaction(async (transaction) => {
      for (const r of rows) {
        const [out] = await (await db()).query<{ inserted: boolean }>(
          `INSERT INTO content_performance_snapshots (brand_id, content_item_id, video_brief_id, provider, source, captured_on, period_days, ${COLUMNS}, external_ref, entered_by)
           VALUES (:brandId, :itemId, :briefId, :provider, :source, :capturedOn, :periodDays, ${NUMBER_KEYS.map((k) => `:${k}`).join(', ')}, :externalRef, :enteredBy)
           ON CONFLICT ((COALESCE(content_item_id, video_brief_id)), provider, source, captured_on, period_days) DO UPDATE SET
             ${NUMBER_KEYS.map((k) => `${k} = COALESCE(EXCLUDED.${k}, content_performance_snapshots.${k})`).join(', ')},
             external_ref = COALESCE(EXCLUDED.external_ref, content_performance_snapshots.external_ref), entered_by = EXCLUDED.entered_by, updated_at = NOW()
           RETURNING (xmax = 0) AS inserted`,
          {
            replacements: {
              brandId: r.brandId, itemId: r.subject.kind === 'post' ? r.subject.id : null, briefId: r.subject.kind === 'video' ? r.subject.id : null,
              provider: r.subject.kind === 'post' ? 'linkedin' : 'youtube', source: r.source, capturedOn: r.capturedOn, periodDays: r.periodDays,
              ...r.numbers, externalRef: r.externalRef, enteredBy: r.enteredBy,
            },
            type: QueryTypes.SELECT, transaction,
          },
        );
        if (out?.inserted) created += 1;
      }
    });
    return { created, updated: rows.length - created };
  },

  async snapshots(brandId) {
    const rows = await (await db()).query<Record<string, unknown>>(
      `SELECT id::text AS id, content_item_id::text AS item_id, video_brief_id::text AS brief_id, source, captured_on, period_days, ${COLUMNS}
         FROM content_performance_snapshots WHERE brand_id = :brandId ORDER BY captured_on DESC, updated_at DESC, id`,
      { replacements: { brandId }, type: QueryTypes.SELECT },
    );
    return rows.map((r) => ({
      id: String(r.id), subject: r.item_id ? { kind: 'post', id: String(r.item_id) } : { kind: 'video', id: String(r.brief_id) },
      source: r.source as SnapshotSource, captured_on: day(r.captured_on), period_days: Number(r.period_days),
      numbers: Object.fromEntries(NUMBER_KEYS.map((k) => [k, num(r[k])])) as unknown as Numbers,
    }));
  },
};
