import { QueryTypes } from 'sequelize';
import { sequelize } from '../../config/database';
import { pieceInWindow } from '../weeklyLive/content/contentStore';
import type { BriefDraft, BriefStatus, ShortCRef, SlotSource } from './videoBriefBuild';

/**
 * Reads and guarded writes for video_briefs (BE6.1). Every write names the state it expects, so the job and the tab can
 * race without one undoing the other:
 *   - insert:  INSERT ... ON CONFLICT (brand_id, local_date, slot_key) DO NOTHING. A second run writes nothing, and a
 *              brief Ali already edited or approved is never overwritten by a regenerated one.
 *   - approve: only WHERE host = 'avatar' AND status = 'waiting_on_ali' AND script_hash = the hash Ali saw AND no
 *              blocked topic. The table's CHECK refuses any release whose approved hash is not the script's own.
 *   - edit:    only WHERE script_hash = the hash the editor saw. An avatar brief goes back to 'waiting_on_ali' and loses
 *              its approval in the same statement, so an edit after approval can never stay released.
 * FAILURE: a database error propagates to the caller (the job logs it per brand; the route answers 500). Nothing
 * retries here: the next daily run fills any brief that is still missing.
 */

export interface BriefView {
  id: string;
  brand_id: string;
  slot_id: string | null;
  local_date: string;
  slot_key: string;
  series_key: string;
  series_name: string;
  host: 'real' | 'avatar';
  format: 'short' | 'long_form';
  script_kind: 'script' | 'outline';
  script: string;
  script_hash: string;
  hook: string;
  on_screen_text: string[];
  length_s_min: number;
  length_s_max: number;
  aspect_ratio: string;
  next_step: string;
  source_links: string[];
  due_date: string;
  disclosure_line: string | null;
  blocked_topics: string[];
  status: BriefStatus;
  script_approved: boolean;
  script_approved_at: string | null;
}

export interface BriefStore {
  slotSources(brandId: string, dates: readonly string[]): Promise<Map<string, SlotSource>>;
  shortC(from: string, to: string): Promise<ShortCRef | null>;
  insert(tenantId: string, brandId: string, brief: BriefDraft): Promise<string | null>;
  list(brandId: string, from: string, to: string): Promise<BriefView[]>;
  get(brandId: string, briefId: string): Promise<BriefView | null>;
  approve(brandId: string, briefId: string, seenHash: string, actorAdminId: string | null): Promise<boolean>;
  edit(brandId: string, briefId: string, seenHash: string, next: { script: string; script_hash: string; blocked_topics: string[] }): Promise<boolean>;
  waitingScripts(brandId: string, from: string): Promise<BriefView[]>;
}

export const slotKeyOf = (localDate: string, slotKey: string): string => `${localDate}|${slotKey}`;

const COLS = `id, brand_id, slot_id, local_date, slot_key, series_key, series_name, host, format, script_kind, script, script_hash, hook,
  on_screen_text, length_s_min, length_s_max, aspect_ratio, next_step, source_links, due_date, disclosure_line, blocked_topics, status,
  script_approved_hash, script_approved_at`;

type Row = Omit<BriefView, 'local_date' | 'due_date' | 'script_approved' | 'script_approved_at'> & {
  local_date: string | Date; due_date: string | Date; script_approved_hash: string | null; script_approved_at: Date | string | null;
};

const day = (v: string | Date): string => (v instanceof Date ? v.toISOString() : String(v)).slice(0, 10);
const toView = (r: Row): BriefView => ({
  id: r.id, brand_id: r.brand_id, slot_id: r.slot_id, local_date: day(r.local_date), slot_key: r.slot_key, series_key: r.series_key,
  series_name: r.series_name, host: r.host, format: r.format, script_kind: r.script_kind, script: r.script, script_hash: r.script_hash,
  hook: r.hook, on_screen_text: r.on_screen_text ?? [], length_s_min: Number(r.length_s_min), length_s_max: Number(r.length_s_max),
  aspect_ratio: r.aspect_ratio, next_step: r.next_step, source_links: r.source_links ?? [], due_date: day(r.due_date),
  disclosure_line: r.disclosure_line, blocked_topics: r.blocked_topics ?? [], status: r.status,
  script_approved: !!r.script_approved_hash && r.script_approved_hash === r.script_hash,
  script_approved_at: r.script_approved_at ? new Date(r.script_approved_at).toISOString() : null,
});

type SourceRow = {
  id: string; local_date: string | Date; slot_key: string;
  idea_title: string | null; idea_body: string | null; idea_meta: Record<string, unknown> | null; post_meta: Record<string, unknown> | null;
};

export const sqlBriefStore: BriefStore = {
  async slotSources(brandId, dates) {
    const out = new Map<string, SlotSource>();
    if (dates.length === 0) return out;
    const rows = await sequelize.query<SourceRow>(
      `SELECT s.id, s.local_date, s.slot_key, i.title AS idea_title, i.body AS idea_body, i.metadata->'idea' AS idea_meta, p.metadata AS post_meta
         FROM content_plan_slots s
         LEFT JOIN content_items i ON i.id = s.idea_item_id
         LEFT JOIN content_items p ON p.id = s.content_item_id
        WHERE s.brand_id = :brandId AND s.local_date IN (:dates)`,
      { replacements: { brandId, dates: [...dates] }, type: QueryTypes.SELECT },
    );
    for (const r of rows) {
      const draft = (r.post_meta?.draft ?? null) as { framing?: { fields?: SlotSource['framing'] } } | null;
      out.set(slotKeyOf(day(r.local_date), r.slot_key), {
        slot_id: r.id,
        idea: r.idea_title != null ? {
          title: r.idea_title, body: r.idea_body ?? '',
          source: String(r.idea_meta?.source ?? ''), source_ref: (r.idea_meta?.source_ref as string | null | undefined) ?? null,
        } : null,
        framing: draft?.framing?.fields ?? null,
      });
    }
    return out;
  },
  async shortC(from, to) {
    const piece = await pieceInWindow('C', from, to);
    if (!piece) return null;
    return {
      session_id: piece.sessionId, session_date: piece.sessionDate, title: piece.plan.title ?? '', ending: piece.plan.ending ?? '',
      stories: (piece.plan.stories ?? []).map((s) => ({ label: s.label, kind: s.kind, url: s.proof?.url ?? null })),
    };
  },
  async insert(tenantId, brandId, b) {
    const rows = await sequelize.query<{ id: string }>(
      `INSERT INTO video_briefs (tenant_id, brand_id, slot_id, local_date, slot_key, series_key, series_name, host, format, script_kind, script,
         script_hash, hook, on_screen_text, length_s_min, length_s_max, aspect_ratio, next_step, source_links, due_date, disclosure_line,
         blocked_topics, status)
       VALUES (:tenantId, :brandId, :slot_id, :local_date, :slot_key, :series_key, :series_name, :host, :format, :script_kind, :script,
         :script_hash, :hook, CAST(:on_screen_text AS JSONB), :length_s_min, :length_s_max, :aspect_ratio, :next_step,
         CAST(:source_links AS JSONB), :due_date, :disclosure_line, CAST(:blocked_topics AS JSONB), :status)
       ON CONFLICT (brand_id, local_date, slot_key) DO NOTHING
       RETURNING id`,
      {
        replacements: {
          ...b, tenantId, brandId, on_screen_text: JSON.stringify(b.on_screen_text), source_links: JSON.stringify(b.source_links),
          blocked_topics: JSON.stringify(b.blocked_topics),
        },
        type: QueryTypes.SELECT,
      },
    );
    return rows[0]?.id ?? null;
  },
  async list(brandId, from, to) {
    const rows = await sequelize.query<Row>(
      `SELECT ${COLS} FROM video_briefs WHERE brand_id = :brandId AND local_date BETWEEN :from AND :to ORDER BY local_date, slot_key`,
      { replacements: { brandId, from, to }, type: QueryTypes.SELECT },
    );
    return rows.map(toView);
  },
  async get(brandId, briefId) {
    const rows = await sequelize.query<Row>(`SELECT ${COLS} FROM video_briefs WHERE brand_id = :brandId AND id = :briefId`,
      { replacements: { brandId, briefId }, type: QueryTypes.SELECT });
    return rows[0] ? toView(rows[0]) : null;
  },
  async approve(brandId, briefId, seenHash, actorAdminId) {
    const rows = await sequelize.query<{ id: string }>(
      `UPDATE video_briefs SET status = 'ready', script_approved_hash = script_hash, script_approved_by = :actorAdminId,
              script_approved_at = NOW(), updated_at = NOW()
        WHERE id = :briefId AND brand_id = :brandId AND host = 'avatar' AND status = 'waiting_on_ali'
          AND script_hash = :seenHash AND jsonb_array_length(blocked_topics) = 0
       RETURNING id`,
      { replacements: { brandId, briefId, seenHash, actorAdminId }, type: QueryTypes.SELECT },
    );
    return rows.length === 1;
  },
  async edit(brandId, briefId, seenHash, next) {
    const rows = await sequelize.query<{ id: string }>(
      `UPDATE video_briefs SET script = :script, script_hash = :script_hash, blocked_topics = CAST(:blocked_topics AS JSONB),
              status = CASE WHEN host = 'avatar' THEN 'waiting_on_ali' ELSE status END,
              script_approved_hash = NULL, script_approved_by = NULL, script_approved_at = NULL, updated_at = NOW()
        WHERE id = :briefId AND brand_id = :brandId AND script_hash = :seenHash AND status IN ('waiting_on_ali', 'ready')
       RETURNING id`,
      { replacements: { brandId, briefId, seenHash, script: next.script, script_hash: next.script_hash, blocked_topics: JSON.stringify(next.blocked_topics) }, type: QueryTypes.SELECT },
    );
    return rows.length === 1;
  },
  async waitingScripts(brandId, from) {
    const rows = await sequelize.query<Row>(
      `SELECT ${COLS} FROM video_briefs WHERE brand_id = :brandId AND host = 'avatar' AND status = 'waiting_on_ali' AND local_date >= :from
        ORDER BY local_date, slot_key`,
      { replacements: { brandId, from }, type: QueryTypes.SELECT },
    );
    return rows.map(toView);
  },
};
