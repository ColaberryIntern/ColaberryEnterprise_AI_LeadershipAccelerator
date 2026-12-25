import { ConnectSession } from '../../models/synapseConnectModels';
import { resolveCode, type Deps as SourceDeps } from './leadSourceService';
import { sequelizeLeadSourceStore } from './leadSourceStore';

/**
 * One anonymous visitor on the public card (SC2.1, R0_DESIGN_NOTE.md section 3). A session is opened by the first card
 * load and attributed to the field source named by the QR's short code, or to the printed-card default when the code
 * is missing, unknown or switched off (leadSourceService.resolveCode).
 *
 * "The card twice for one visitor reuses the session": the browser keeps the session id the server issued and sends
 * it back. A known id is resumed as it is, keeping its first attribution (a visitor who later scans a different code
 * is still the same visit). No fingerprint and no tracker: visitor_id stays null here; it is set only from a consented
 * visitor id by a later step. A session id is a random UUID, so it cannot be guessed to read someone else's session.
 */
export interface SessionRow {
  id: string;
  field_lead_source_id: string;
  visitor_id: string | null;
  correlation_id: string;
  created_at: Date;
}

export interface SessionStore {
  insert(row: { field_lead_source_id: string; correlation_id: string }): Promise<SessionRow>;
  findById(id: string): Promise<SessionRow | null>;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const toRow = (m: ConnectSession): SessionRow => ({
  id: m.id, field_lead_source_id: m.field_lead_source_id, visitor_id: m.visitor_id, correlation_id: m.correlation_id, created_at: m.created_at,
});

export const sequelizeSessionStore: SessionStore = {
  async insert(row) {
    return toRow(await ConnectSession.create({ ...row, visitor_id: null }));
  },
  async findById(id) {
    const m = await ConnectSession.findByPk(id);
    return m ? toRow(m) : null;
  },
};

export interface SessionDeps { sessions: SessionStore; sources: SourceDeps }

const defaults: SessionDeps = {
  sessions: sequelizeSessionStore,
  sources: { store: sequelizeLeadSourceStore, now: () => new Date(), code: () => '' },
};

export async function createSession(fieldLeadSourceId: string, correlationId: string, deps: SessionDeps = defaults): Promise<SessionRow> {
  return deps.sessions.insert({ field_lead_source_id: fieldLeadSourceId, correlation_id: correlationId });
}

/** null for a malformed or unknown id: callers treat both as "no session yet". */
export async function getSession(id: string | null | undefined, deps: SessionDeps = defaults): Promise<SessionRow | null> {
  if (typeof id !== 'string' || !UUID.test(id)) return null;
  return deps.sessions.findById(id.toLowerCase());
}

export interface StartInput { code?: string | null; sessionId?: string | null; correlationId: string }
export interface StartResult { session: SessionRow; resumed: boolean; matched: boolean }

/** Resume the visitor's session when they bring a known one; otherwise open one on the code's source. */
export async function startOrResume(input: StartInput, deps: SessionDeps = defaults): Promise<StartResult> {
  const existing = await getSession(input.sessionId, deps);
  if (existing) return { session: existing, resumed: true, matched: true };
  const { source, matched } = await resolveCode(input.code, deps.sources);
  return { session: await createSession(source.id, input.correlationId, deps), resumed: false, matched };
}
