import { z } from 'zod';
import { QueryTypes } from 'sequelize';
import { sequelize } from '../../config/database';
import { ConnectSession } from '../../models/synapseConnectModels';
import { getSession, sequelizeSessionStore, type SessionDeps } from './connectSessionService';
import { sequelizeLeadSourceStore } from './leadSourceStore';
import { logConnect } from './connectLog';

/**
 * SC8.2 (R5_DESIGN_NOTE.md D3): every tap on the public card, recorded first-party and joined to a person.
 *
 * - Keyed by the server-issued visit id the card already holds: no fingerprint, no third-party script.
 * - Only names from TAP_NAMES and short key-like targets (an opportunity key, a tile key, a story slug). Typed text is
 *   never accepted: the target pattern refuses spaces, so an answer, a name or an email cannot ride along.
 * - At most 50 taps a batch and 2,000 a visit. Past the cap the call still answers 200 and the extra taps are dropped,
 *   with ONE `synapse_connect_events_capped` log (the batch that crosses the cap).
 * - Idempotent: UNIQUE (session_id, seq) plus ON CONFLICT DO NOTHING, so a retried or replayed batch adds nothing.
 *
 * Failure modes: an unknown or malformed visit id is `no_session` (404 at the route); a database error propagates to
 * the route, which logs its class and answers 500 (the card retries once and then drops the batch; taps are best effort).
 */

export const TAP_NAMES = [
  'tile_open', 'offering_action', 'partner_open', 'sheet_close',
  'save_contact', 'linkedin_open', 'exchange_open', 'exchange_sent',
  'sample_chip', 'answer_sent', 'opportunity_open', 'custom_problem', 'back',
  'unit_switch', 'slider_change', 'watch_run', 'run_approve',
  'blueprint_get', 'blueprint_saved', 'copy_link', 'build_with_ali', 'other_opportunities',
  'story_open', 'signup_sent', 'qr_share_open', 'website_open',
  // SP2.1: a Solution Pack opened from the card's gold-star options; the target is the pack slug.
  'pack_option_open',
] as const;
export type TapName = (typeof TAP_NAMES)[number];

export const SESSION_TAP_CAP = 2000;
export const BATCH_MAX = 50;

/** Key-like only: letters, digits and . _ : / - (no spaces), so free text cannot be stored. */
const TARGET = z.string().trim().max(120).regex(/^[A-Za-z0-9][A-Za-z0-9._:/-]*$/, 'A target is a key, not text');

export const TAP = z.object({
  seq: z.number().int().min(1).max(1_000_000),
  name: z.enum(TAP_NAMES),
  target: TARGET.optional(),
}).strict();

export const EVENTS_BODY = z.object({ taps: z.array(TAP).min(1).max(BATCH_MAX) }).strict();
export type EventsBody = z.infer<typeof EVENTS_BODY>;
export type Tap = z.infer<typeof TAP>;

/** Keep the first tap for each seq (a batch can carry a duplicate after a client retry). */
export function dedupeTaps(taps: Tap[]): Tap[] {
  const seen = new Set<number>();
  return taps.filter((t) => (seen.has(t.seq) ? false : (seen.add(t.seq), true)));
}

export interface TapRow { name: string; target: string | null; seq: number; created_at: Date }

export interface TapStore {
  count(sessionId: string): Promise<number>;
  /** Insert, skipping any (session_id, seq) already stored; returns how many rows were new. */
  insert(sessionId: string, taps: Tap[], correlationId: string): Promise<number>;
  listForSession(sessionId: string): Promise<TapRow[]>;
  /** `claimed`: the visit's enrollment_id is set (SC8.3: the person signed in and claimed it). */
  listForLead(leadId: number, limit: number): Promise<Array<TapRow & { session_id: string; session_started: Date; claimed?: boolean }>>;
}

export const sequelizeTapStore: TapStore = {
  async count(sessionId) {
    const rows = await sequelize.query<{ n: number }>('SELECT COUNT(*)::int AS n FROM connect_events WHERE session_id = :sessionId', {
      replacements: { sessionId }, type: QueryTypes.SELECT,
    });
    return rows[0]?.n ?? 0;
  },
  async insert(sessionId, taps, correlationId) {
    if (taps.length === 0) return 0;
    const replacements: Record<string, unknown> = { sessionId, correlationId };
    const values = taps.map((t, i) => {
      replacements[`q${i}`] = t.seq; replacements[`n${i}`] = t.name; replacements[`t${i}`] = t.target ?? null;
      return `(:sessionId, :q${i}, :n${i}, :t${i}, :correlationId)`;
    });
    const rows = await sequelize.query<{ id: string }>(
      `INSERT INTO connect_events (session_id, seq, name, target, correlation_id) VALUES ${values.join(', ')}
       ON CONFLICT (session_id, seq) DO NOTHING RETURNING id`,
      { replacements, type: QueryTypes.SELECT },
    );
    return rows.length;
  },
  async listForSession(sessionId) {
    return sequelize.query<TapRow>(
      'SELECT name, target, seq, created_at FROM connect_events WHERE session_id = :sessionId ORDER BY seq ASC LIMIT 2000',
      { replacements: { sessionId }, type: QueryTypes.SELECT },
    );
  },
  async listForLead(leadId, limit) {
    return sequelize.query<TapRow & { session_id: string; session_started: Date; claimed: boolean }>(
      `SELECT e.session_id, s.created_at AS session_started, (s.enrollment_id IS NOT NULL) AS claimed, e.name, e.target, e.seq, e.created_at
         FROM connect_events e JOIN connect_sessions s ON s.id = e.session_id
        WHERE s.lead_id = :leadId
        ORDER BY s.created_at DESC, e.seq ASC LIMIT :limit`,
      { replacements: { leadId, limit }, type: QueryTypes.SELECT },
    );
  },
};

export interface EventDeps { sessions: SessionDeps; store: TapStore }

export const defaultEventDeps = (): EventDeps => ({
  sessions: { sessions: sequelizeSessionStore, sources: { store: sequelizeLeadSourceStore, now: () => new Date(), code: () => '' } },
  store: sequelizeTapStore,
});

export type RecordResult =
  | { status: 'no_session' }
  | { status: 'ok'; accepted: number; dropped: number };

export async function recordTaps(sessionId: string, body: EventsBody, correlationId: string, deps: EventDeps): Promise<RecordResult> {
  const session = await getSession(sessionId, deps.sessions);
  if (!session) return { status: 'no_session' };
  const taps = dedupeTaps(body.taps);
  const before = await deps.store.count(session.id);
  const room = Math.max(0, SESSION_TAP_CAP - before);
  const keep = taps.slice(0, room);
  const dropped = taps.length - keep.length;
  if (dropped > 0 && before < SESSION_TAP_CAP) {
    logConnect({ level: 'warn', event: 'synapse_connect_events_capped', correlationId, outcome: 'partial', context: { session_id: session.id, cap: SESSION_TAP_CAP, dropped } });
  }
  const accepted = await deps.store.insert(session.id, keep, correlationId);
  return { status: 'ok', accepted, dropped };
}

/* ---------------- The lead page and the Activity summary ---------------- */

const LABELS: Record<TapName, string> = {
  tile_open: 'Opened a "How can I help" tile', offering_action: 'Used an offering link', partner_open: 'Opened a partner',
  sheet_close: 'Closed a panel', save_contact: 'Saved your contact', linkedin_open: 'Opened LinkedIn', exchange_open: 'Opened Exchange',
  exchange_sent: 'Sent Exchange', sample_chip: 'Used a sample question', answer_sent: 'Asked about their business',
  opportunity_open: 'Opened an opportunity', custom_problem: 'Chose "a different problem"', back: 'Went back',
  unit_switch: 'Switched the figure unit', slider_change: 'Adjusted a number', watch_run: 'Watched the AI workforce run',
  run_approve: 'Approved a step in the run', blueprint_get: 'Opened "Get my AI Blueprint"', blueprint_saved: 'Saved the blueprint',
  copy_link: 'Copied the private link', build_with_ali: 'Tapped "Build this with Ali"', other_opportunities: 'Looked at the other opportunities',
  story_open: 'Opened a story', signup_sent: 'Created an account (sign-in email sent)',
  qr_share_open: 'Opened the QR code to share the card',
  website_open: 'Opened the company website from the logo',
  pack_option_open: 'Opened a Solution Pack demo',
};
export const tapLabel = (name: string): string => LABELS[name as TapName] ?? name;

export interface LeadCardVisit {
  session_id: string;
  started_at: string;
  /** True once the person signed in and claimed the visit (SC8.3); until then a typed email attached these taps. */
  confirmed: boolean;
  taps: Array<{ name: string; label: string; target: string | null; at: string }>;
}

export const LEAD_TAP_LIMIT = 500;

export async function cardVisitsForLead(leadId: number, store: TapStore = sequelizeTapStore): Promise<LeadCardVisit[]> {
  const rows = await store.listForLead(leadId, LEAD_TAP_LIMIT);
  const visits = new Map<string, LeadCardVisit>();
  for (const r of rows) {
    const v = visits.get(r.session_id) ?? { session_id: r.session_id, started_at: new Date(r.session_started).toISOString(), confirmed: r.claimed === true, taps: [] };
    v.taps.push({ name: r.name, label: tapLabel(r.name), target: r.target, at: new Date(r.created_at).toISOString() });
    visits.set(r.session_id, v);
  }
  return [...visits.values()];
}

export interface SummaryDeps {
  leadOf(sessionId: string): Promise<number | null>;
  store: Pick<TapStore, 'listForSession'>;
  exists(leadId: number, sessionId: string): Promise<boolean>;
  log(params: { lead_id: number; type: string; subject: string; body: string; metadata: Record<string, unknown> }): Promise<unknown>;
}

async function defaultSummaryDeps(): Promise<SummaryDeps> {
  const [{ logActivity }, { default: Activity }] = await Promise.all([import('../activityService'), import('../../models/Activity')]);
  return {
    leadOf: async (sessionId) => ((await ConnectSession.findByPk(sessionId, { attributes: ['lead_id'] })) as { lead_id?: number | null } | null)?.lead_id ?? null,
    store: sequelizeTapStore,
    exists: async (leadId, sessionId) => Boolean(await Activity.findOne({
      // `as never`: Sequelize's WhereOptions type does not model a nested JSONB containment filter; same query shape as connectLeadBridge's activityExists.
      where: { lead_id: leadId, metadata: { subtype: 'synapse_connect_taps', session_id: sessionId } } as never,
      attributes: ['id'],
    })),
    log: (params) => logActivity(params),
  };
}

/** The activity body: one line per tap in order, at most 30 lines. */
export function summarizeTaps(taps: TapRow[]): { subject: string; body: string; counts: Record<string, number> } {
  const counts: Record<string, number> = {};
  for (const t of taps) counts[t.name] = (counts[t.name] ?? 0) + 1;
  const lines = taps.slice(0, 30).map((t) => `${tapLabel(t.name)}${t.target ? ` (${t.target})` : ''}`);
  if (taps.length > 30) lines.push(`and ${taps.length - 30} more`);
  return { subject: `Synapse Connect: explored the card (${taps.length} tap${taps.length === 1 ? '' : 's'})`, body: lines.join('\n'), counts };
}

/**
 * One Activity row per visit, written when the visit is linked to a lead (Exchange, the blueprint email, later the
 * signup). Idempotent per (lead, visit). Never throws: a failure is logged with its class and the caller carries on,
 * because the lead itself was already saved.
 */
export async function summarizeVisitForLead(sessionId: string, correlationId: string, given?: SummaryDeps): Promise<void> {
  try {
    const deps = given ?? (await defaultSummaryDeps());
    const leadId = await deps.leadOf(sessionId);
    if (!leadId) return;
    const taps = await deps.store.listForSession(sessionId);
    if (taps.length === 0 || (await deps.exists(leadId, sessionId))) return;
    const s = summarizeTaps(taps);
    await deps.log({
      lead_id: leadId, type: 'system', subject: s.subject, body: s.body,
      metadata: { subtype: 'synapse_connect_taps', session_id: sessionId, taps: taps.length, counts: s.counts, confirmed: false, correlation_id: correlationId },
    });
  } catch (err) {
    const errorClass = (err as { errorClass?: string })?.errorClass || (err as Error)?.name || 'UnknownError';
    logConnect({ level: 'error', event: 'synapse_connect_taps_summary_failed', correlationId, outcome: 'failure', errorClass, context: { session_id: sessionId } });
  }
}
