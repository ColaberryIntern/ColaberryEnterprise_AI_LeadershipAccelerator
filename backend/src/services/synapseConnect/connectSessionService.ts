import { QueryTypes } from 'sequelize';
import { sequelize } from '../../config/database';
import { ConnectSession } from '../../models/synapseConnectModels';
import { resolveCode, type Deps as SourceDeps } from './leadSourceService';
import { sequelizeLeadSourceStore } from './leadSourceStore';
import { logConnect } from './connectLog';
import { BURST_SQL, SCANNER_BURST_WINDOW_SECONDS, SCANNER_MIN_SOURCES, isBotUserAgent } from './connectScanner';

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
 *
 * Scanner visits (Ali 2026-12-30, connectScanner.ts): a NEW session stores the visitor's client key (an HMAC of the
 * IP, never the IP) and opens already marked is_scanner when the User-Agent is a known bot; then one statement marks a
 * burst (same client key, several sources within seconds). A resume does neither. Detection is best effort: a failure
 * is logged with its class and the visitor still gets the card.
 */
export interface SessionRow {
  id: string;
  field_lead_source_id: string;
  visitor_id: string | null;
  correlation_id: string;
  is_internal: boolean;
  /** An email link scanner or bot opened the card (connectScanner.ts); only ever turns on. */
  is_scanner: boolean;
  visit_count: number;
  created_at: Date;
}

export interface SessionInsert {
  field_lead_source_id: string;
  correlation_id: string;
  is_internal?: boolean;
  is_scanner?: boolean;
  /** HMAC of the client IP (connectScanner.clientKeyOf); null when the request carried no IP. */
  client_key?: string | null;
}

export interface SessionStore {
  insert(row: SessionInsert): Promise<SessionRow>;
  findById(id: string): Promise<SessionRow | null>;
  /** visit_count + 1, last_seen_at = now, is_internal OR internal, in one statement; null when the id is unknown. */
  resume(id: string, internal: boolean): Promise<SessionRow | null>;
  /** BURST_SQL: mark this new session's scanner burst; returns the ids newly marked ([] when it is not a burst). */
  markScannerBurst(id: string, clientKey: string): Promise<string[]>;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** From a model instance or a RETURNING row (pg may hand back visit_count as a string on some drivers). */
const toRow = (m: SessionRow): SessionRow => ({
  id: m.id, field_lead_source_id: m.field_lead_source_id, visitor_id: m.visitor_id, correlation_id: m.correlation_id,
  is_internal: Boolean(m.is_internal), is_scanner: Boolean(m.is_scanner), visit_count: Number(m.visit_count ?? 1), created_at: m.created_at,
});

export const RESUME_SQL = `UPDATE connect_sessions
SET visit_count = visit_count + 1, last_seen_at = NOW(), is_internal = (is_internal OR :internal), updated_at = NOW()
WHERE id = :id
RETURNING id, field_lead_source_id, visitor_id, correlation_id, is_internal, is_scanner, visit_count, created_at`;

export const sequelizeSessionStore: SessionStore = {
  async insert(row) {
    return toRow(await ConnectSession.create({
      ...row, is_internal: row.is_internal === true, is_scanner: row.is_scanner === true, client_key: row.client_key ?? null,
      visit_count: 1, last_seen_at: new Date(), visitor_id: null,
    }));
  },
  async findById(id) {
    const m = await ConnectSession.findByPk(id);
    return m ? toRow(m) : null;
  },
  async resume(id, internal) {
    const rows = await sequelize.query<SessionRow>(RESUME_SQL, { replacements: { id, internal }, type: QueryTypes.SELECT });
    return rows[0] ? toRow(rows[0]) : null;
  },
  async markScannerBurst(id, clientKey) {
    const rows = await sequelize.query<{ id: string }>(BURST_SQL, {
      replacements: { id, clientKey, windowSeconds: SCANNER_BURST_WINDOW_SECONDS, minSources: SCANNER_MIN_SOURCES }, type: QueryTypes.SELECT,
    });
    return rows.map((r) => r.id);
  },
};

export interface SessionDeps { sessions: SessionStore; sources: SourceDeps }

const defaults: SessionDeps = {
  sessions: sequelizeSessionStore,
  sources: { store: sequelizeLeadSourceStore, now: () => new Date(), code: () => '' },
};

export interface VisitorSignals { clientKey?: string | null; userAgent?: string | null }

export async function createSession(
  fieldLeadSourceId: string, correlationId: string, deps: SessionDeps = defaults, internal = false, visitor: VisitorSignals = {},
): Promise<SessionRow> {
  return deps.sessions.insert({
    field_lead_source_id: fieldLeadSourceId, correlation_id: correlationId, is_internal: internal,
    is_scanner: isBotUserAgent(visitor.userAgent), client_key: visitor.clientKey ?? null,
  });
}

const errorClassOf = (err: unknown): string => (err as { errorClass?: string })?.errorClass || (err as Error)?.name || 'UnknownError';

/**
 * Mark the new session's scanner burst, never throwing: a database error here is logged (error_class) and the card
 * still loads, because losing a scanner flag costs one inflated count and failing the card costs a real visitor.
 * No retry: the next new session from the same client key runs the same statement over the same window.
 * Returns the ids newly marked ([] with no client key, no burst, or on failure).
 */
export async function markScannerBurst(session: SessionRow, clientKey: string | null | undefined, correlationId: string, deps: SessionDeps = defaults): Promise<string[]> {
  if (!clientKey) return [];
  const started = Date.now();
  try {
    const marked = await deps.sessions.markScannerBurst(session.id, clientKey);
    if (marked.length > 0) {
      logConnect({
        level: 'info', event: 'synapse_connect_scanner_burst_marked', correlationId, outcome: 'success', durationMs: Date.now() - started,
        context: { session_id: session.id, marked: marked.length },
      });
    }
    return marked;
  } catch (err) {
    logConnect({
      level: 'warn', event: 'synapse_connect_scanner_detect_failed', correlationId, outcome: 'failure', durationMs: Date.now() - started,
      errorClass: errorClassOf(err), context: { session_id: session.id, message: (err as Error)?.message?.slice(0, 200) },
    });
    return [];
  }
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
  /** HMAC of the client IP (connectScanner.clientKeyOf); groups a scanner's burst. Never the IP itself. */
  clientKey?: string | null;
  userAgent?: string | null;
}
export interface StartResult { session: SessionRow; resumed: boolean; matched: boolean }

/** Resume the visitor's session when they bring a known one (counting the visit); otherwise open one on the code's source. */
export async function startOrResume(input: StartInput, deps: SessionDeps = defaults): Promise<StartResult> {
  const valid = validId(input.sessionId);
  const existing = valid ? await deps.sessions.resume(valid, input.internal === true) : null;
  if (existing) return { session: existing, resumed: true, matched: true };
  const { source, matched } = await resolveCode(input.code, deps.sources);
  const created = await createSession(source.id, input.correlationId, deps, input.internal === true, { clientKey: input.clientKey, userAgent: input.userAgent });
  const marked = await markScannerBurst(created, input.clientKey, input.correlationId, deps);
  const session = marked.includes(created.id) ? { ...created, is_scanner: true } : created;
  return { session, resumed: false, matched };
}
