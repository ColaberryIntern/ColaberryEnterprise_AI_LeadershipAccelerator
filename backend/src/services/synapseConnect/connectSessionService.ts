import { QueryTypes } from 'sequelize';
import { sequelize } from '../../config/database';
import { ConnectSession } from '../../models/synapseConnectModels';
import { resolveCode, type Deps as SourceDeps } from './leadSourceService';
import { sequelizeLeadSourceStore } from './leadSourceStore';

/**
 * One anonymous visitor on the public card (SC2.1, R0_DESIGN_NOTE.md section 3). A session is opened by the first card
 * load and attributed to the field source named by the QR's short code, or to the printed-card default when the code
 * is missing, unknown or past its end date (leadSourceService.resolveCode).
 *
 * "The card twice for one visitor reuses the session": the browser keeps the session id the server issued and sends
 * it back. A known id is resumed, keeping its first attribution (a visitor who later scans a different code is still
 * the same visit). No fingerprint and no tracker: visitor_id stays null here; it is set only from a consented visitor
 * id by a later step. A session id is a random UUID, so it cannot be guessed to read someone else's session.
 *
 * Card performance (Ali 2026-12-30): a resume is ONE atomic UPDATE that bumps visit_count, stamps last_seen_at and
 * marks the session internal when an admin is signed in on that browser. is_internal only ever turns on (OR), so a
 * session Ali opened while signed in never counts as an outside visit again, even if he later signs out.
 */
export interface SessionRow {
  id: string;
  field_lead_source_id: string;
  visitor_id: string | null;
  correlation_id: string;
  is_internal: boolean;
  visit_count: number;
  created_at: Date;
}

export interface SessionStore {
  insert(row: { field_lead_source_id: string; correlation_id: string; is_internal?: boolean }): Promise<SessionRow>;
  findById(id: string): Promise<SessionRow | null>;
  /** visit_count + 1, last_seen_at = now, is_internal OR internal, in one statement; null when the id is unknown. */
  resume(id: string, internal: boolean): Promise<SessionRow | null>;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** From a model instance or a RETURNING row (pg may hand back visit_count as a string on some drivers). */
const toRow = (m: SessionRow): SessionRow => ({
  id: m.id, field_lead_source_id: m.field_lead_source_id, visitor_id: m.visitor_id, correlation_id: m.correlation_id,
  is_internal: Boolean(m.is_internal), visit_count: Number(m.visit_count ?? 1), created_at: m.created_at,
});

export const RESUME_SQL = `UPDATE connect_sessions
SET visit_count = visit_count + 1, last_seen_at = NOW(), is_internal = (is_internal OR :internal), updated_at = NOW()
WHERE id = :id
RETURNING id, field_lead_source_id, visitor_id, correlation_id, is_internal, visit_count, created_at`;

export const sequelizeSessionStore: SessionStore = {
  async insert(row) {
    return toRow(await ConnectSession.create({ ...row, is_internal: row.is_internal === true, visit_count: 1, last_seen_at: new Date(), visitor_id: null }));
  },
  async findById(id) {
    const m = await ConnectSession.findByPk(id);
    return m ? toRow(m) : null;
  },
  async resume(id, internal) {
    const rows = await sequelize.query<SessionRow>(RESUME_SQL, { replacements: { id, internal }, type: QueryTypes.SELECT });
    return rows[0] ? toRow(rows[0]) : null;
  },
};

export interface SessionDeps { sessions: SessionStore; sources: SourceDeps }

const defaults: SessionDeps = {
  sessions: sequelizeSessionStore,
  sources: { store: sequelizeLeadSourceStore, now: () => new Date(), code: () => '' },
};

export async function createSession(fieldLeadSourceId: string, correlationId: string, deps: SessionDeps = defaults, internal = false): Promise<SessionRow> {
  return deps.sessions.insert({ field_lead_source_id: fieldLeadSourceId, correlation_id: correlationId, is_internal: internal });
}

const validId = (id: string | null | undefined): string | null => (typeof id === 'string' && UUID.test(id) ? id.toLowerCase() : null);

/** null for a malformed or unknown id: callers treat both as "no session yet". */
export async function getSession(id: string | null | undefined, deps: SessionDeps = defaults): Promise<SessionRow | null> {
  const valid = validId(id);
  return valid ? deps.sessions.findById(valid) : null;
}

export interface StartInput {
  code?: string | null;
  sessionId?: string | null;
  correlationId: string;
  /** An admin is signed in on this browser (routes/aliPublicRoutes.ts verifies the bearer); the visit is ours. */
  internal: boolean;
}
export interface StartResult { session: SessionRow; resumed: boolean; matched: boolean }

/** Resume the visitor's session when they bring a known one (counting the visit); otherwise open one on the code's source. */
export async function startOrResume(input: StartInput, deps: SessionDeps = defaults): Promise<StartResult> {
  const valid = validId(input.sessionId);
  const existing = valid ? await deps.sessions.resume(valid, input.internal === true) : null;
  if (existing) return { session: existing, resumed: true, matched: true };
  const { source, matched } = await resolveCode(input.code, deps.sources);
  return { session: await createSession(source.id, input.correlationId, deps, input.internal === true), resumed: false, matched };
}
