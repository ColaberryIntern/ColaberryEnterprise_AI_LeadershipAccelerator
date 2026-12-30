import { QueryTypes } from 'sequelize';
import { sequelize } from '../../config/database';
import { ConnectSession } from '../../models/synapseConnectModels';

/**
 * Data access for the try-it demo (SP1.2). Reuses connect_sessions and connect_events: a demo is a Connect visit,
 * so card performance counts it per source with no new table.
 *
 * - claimTurn: ONE atomic UPDATE takes a turn while the session has turns left (connect_sessions.model_calls, which a
 *   pack session uses for nothing else), so two taps can never both take the last turn.
 * - recordEvent: server-recorded events at seq SERVER_SEQ_BASE + n. The card's own taps count up from 1 and stop at
 *   2,000 a visit, so the two ranges never meet; UNIQUE (session_id, seq) + ON CONFLICT DO NOTHING makes a replay
 *   add nothing (a started demo is one event however many times the page loads).
 * - callsToday: today's demo model calls (Central day), from ai_events, for the daily ceiling.
 * Errors propagate: the service fails closed on them.
 */
export const SERVER_SEQ_BASE = 900_000;
export const SEQ_STARTED = SERVER_SEQ_BASE;
export const SEQ_LEAD_SHARED = SERVER_SEQ_BASE + 99;
export const seqForTurn = (turn: number): number => SERVER_SEQ_BASE + turn;

export const SEQ_SUMMARY = SERVER_SEQ_BASE + 50;
export const PACK_EVENT_NAMES = ['pack_demo_started', 'pack_demo_message', 'pack_demo_summary', 'pack_lead_shared'] as const;
export type PackEventName = (typeof PACK_EVENT_NAMES)[number];

export const KNOWLEDGE_DAYS = 30;
export const SITE_CACHE_HOURS = 24;

/** One demo's settings and site text (solution_pack_demos). */
export interface DemoRecord {
  session_id: string;
  pack_slug: string;
  settings: unknown;
  site_key: string | null;
  site_text: string | null;
  site_status: 'read' | 'cached' | 'failed' | 'skipped' | 'none';
  created_at: Date;
}

export interface KnowledgeStore {
  /** Insert or replace the session's demo (a visitor who starts again with new settings replaces the old ones). */
  saveDemo(row: Omit<DemoRecord, 'created_at'>): Promise<void>;
  findDemo(sessionId: string): Promise<DemoRecord | null>;
  /** The newest site text read for this site in the last SITE_CACHE_HOURS, or null. */
  recentSiteText(siteKey: string): Promise<string | null>;
  /** Site reads (not cache hits) since midnight Central, for the per-day cap. */
  siteReadsToday(): Promise<number>;
  /** Delete demos older than KNOWLEDGE_DAYS; returns how many. */
  purgeExpired(): Promise<number>;
}

export const SAVE_DEMO_SQL = `INSERT INTO solution_pack_demos (session_id, pack_slug, settings, site_key, site_text, site_status)
VALUES (:session_id, :pack_slug, CAST(:settings AS jsonb), :site_key, :site_text, :site_status)
ON CONFLICT (session_id) DO UPDATE SET pack_slug = EXCLUDED.pack_slug, settings = EXCLUDED.settings, site_key = EXCLUDED.site_key,
  site_text = EXCLUDED.site_text, site_status = EXCLUDED.site_status, updated_at = NOW()`;
export const RECENT_SITE_SQL = `SELECT site_text FROM solution_pack_demos
WHERE site_key = :siteKey AND site_status IN ('read', 'cached') AND site_text IS NOT NULL
  AND created_at >= NOW() - make_interval(hours => :hours)
ORDER BY created_at DESC LIMIT 1`;
export const SITE_READS_TODAY_SQL = `SELECT COUNT(*)::int AS n FROM solution_pack_demos
WHERE site_status = 'read' AND created_at >= (date_trunc('day', NOW() AT TIME ZONE 'America/Chicago') AT TIME ZONE 'America/Chicago')`;
export const PURGE_SQL = `DELETE FROM solution_pack_demos WHERE created_at < NOW() - make_interval(days => :days) RETURNING id`;

export const sequelizeKnowledgeStore: KnowledgeStore = {
  async saveDemo(row) {
    await sequelize.query(SAVE_DEMO_SQL, { replacements: { ...row, settings: JSON.stringify(row.settings) } });
  },
  async findDemo(sessionId) {
    const rows = await sequelize.query<DemoRecord>(
      'SELECT session_id::text AS session_id, pack_slug, settings, site_key, site_text, site_status, created_at FROM solution_pack_demos WHERE session_id = :sessionId',
      { replacements: { sessionId }, type: QueryTypes.SELECT },
    );
    return rows[0] ?? null;
  },
  async recentSiteText(siteKey) {
    const rows = await sequelize.query<{ site_text: string }>(RECENT_SITE_SQL, { replacements: { siteKey, hours: SITE_CACHE_HOURS }, type: QueryTypes.SELECT });
    return rows[0]?.site_text ?? null;
  },
  async siteReadsToday() {
    const rows = await sequelize.query<{ n: number | string }>(SITE_READS_TODAY_SQL, { type: QueryTypes.SELECT });
    return Number(rows[0]?.n ?? 0);
  },
  async purgeExpired() {
    const rows = await sequelize.query<{ id: string }>(PURGE_SQL, { replacements: { days: KNOWLEDGE_DAYS }, type: QueryTypes.SELECT });
    return rows.length;
  },
};

export interface DemoStore {
  /** The turn number just taken (1-based), or null when the session has none left or does not exist. */
  claimTurn(sessionId: string, maxTurns: number): Promise<number | null>;
  /** True when the event was new. */
  recordEvent(sessionId: string, seq: number, name: PackEventName, target: string, correlationId: string): Promise<boolean>;
  callsToday(workflowId: string): Promise<number>;
  /** Remember the lead on the session; keeps the first lead if one is already set. Returns the session's lead id. */
  linkLead(sessionId: string, leadId: number): Promise<number | null>;
  leadOf(sessionId: string): Promise<number | null>;
}

export const CLAIM_TURN_SQL = `UPDATE connect_sessions SET model_calls = model_calls + 1, updated_at = NOW()
WHERE id = :id AND model_calls < :max RETURNING model_calls`;

export const RECORD_EVENT_SQL = `INSERT INTO connect_events (session_id, seq, name, target, correlation_id)
VALUES (:sessionId, :seq, :name, :target, :correlationId) ON CONFLICT (session_id, seq) DO NOTHING RETURNING id`;

export const CALLS_TODAY_SQL = `SELECT COUNT(*)::int AS n FROM ai_events
WHERE workflow_id = :workflowId
  AND created_at >= (date_trunc('day', NOW() AT TIME ZONE 'America/Chicago') AT TIME ZONE 'America/Chicago')`;

export const sequelizeDemoStore: DemoStore = {
  async claimTurn(sessionId, maxTurns) {
    const rows = await sequelize.query<{ model_calls: number | string }>(CLAIM_TURN_SQL, { replacements: { id: sessionId, max: maxTurns }, type: QueryTypes.SELECT });
    return rows[0] ? Number(rows[0].model_calls) : null;
  },
  async recordEvent(sessionId, seq, name, target, correlationId) {
    const rows = await sequelize.query<{ id: string }>(RECORD_EVENT_SQL, { replacements: { sessionId, seq, name, target, correlationId }, type: QueryTypes.SELECT });
    return rows.length === 1;
  },
  async callsToday(workflowId) {
    const rows = await sequelize.query<{ n: number | string }>(CALLS_TODAY_SQL, { replacements: { workflowId }, type: QueryTypes.SELECT });
    const n = Number(rows[0]?.n ?? 0);
    if (!Number.isFinite(n)) throw new TypeError('packDemoStore: ai_events count is not a number');
    return n;
  },
  async linkLead(sessionId, leadId) {
    await ConnectSession.update({ lead_id: leadId }, { where: { id: sessionId, lead_id: null } });
    return sequelizeDemoStore.leadOf(sessionId);
  },
  async leadOf(sessionId) {
    const m = await ConnectSession.findByPk(sessionId, { attributes: ['lead_id'] });
    return m?.lead_id ?? null;
  },
};
