import { randomBytes } from 'crypto';
import { Op } from 'sequelize';
import { z } from 'zod';
import { ConnectSession } from '../../models/synapseConnectModels';
import { sendFirstContactAsAli, type SendFirstContactAsAliInput, type SendReplyAsAliOutcome } from '../email/sendReplyAsAli';
import { buildBlueprintEmail } from './blueprintEmail';
import { sendableBody } from './followUpDrafter';
import { publicProfile, selectedFor, selectOpportunity, type AnswerDeps, type SelectedOpportunity } from './connectAnswerService';
import { bridgeToLead, type BridgeDeps } from './connectLeadBridge';
import { logConnect } from './connectLog';
import { summarizeVisitForLead } from './connectEvents';
import { getSession, sequelizeSessionStore, type SessionDeps } from './connectSessionService';
import { EXPRESS_RESULT } from './expressContract';
import { sequelizeLeadSourceStore, type LeadSourceStore } from './leadSourceStore';
import { RETURN_INPUTS } from './returnModel';

/**
 * Get my AI Blueprint (SC4.4, kit PC-10, LD-1): save the visitor's blueprint to a private link, and email the link
 * when they give an email.
 *
 * - The link: /ali/b/<token>, 24 random bytes (unguessable), on connect_sessions.blueprint_token, live for
 *   BLUEPRINT_DAYS. One session keeps one live token: a second save reuses it (and records the latest pick and
 *   inputs, so the link shows what they last saw); a save after it lapsed mints a new one. The token is set with a
 *   conditional UPDATE, so two taps at once cannot leave two tokens. Unknown, lapsed or unreadable reads are null and
 *   the page shows the standard card.
 * - Email is optional for the link and required for the email. With one, the visitor becomes a Lead through
 *   connectLeadBridge (method card_blueprint; the same email twice is one lead), the session remembers it, and the
 *   link goes out through sendFirstContactAsAli: Ali's From and BCC, kill switch, style lint, and the email ledger.
 * - One email per link: the ledger key is (recipient, subject, synapse-connect-blueprint-<token>). A second save with
 *   the same email is refused by the ledger as already sent; a failed send leaves the claim retryable, so the next tap
 *   sends exactly once. The email carries the link only (blueprintEmail.ts, M0 C2).
 *
 * Failure-first: (1) a malformed body never gets here (the route validates); unknown session, no answer yet and a key
 * that was not offered return the same statuses as select. (2) No retry here: the visitor taps again. (3) Save and
 * lead errors propagate (the route answers 500 and logs the class); a send error never fails the save: it is logged
 * with its error class and the visitor is told the email did not go, with the link already in hand. (4) Not handled:
 * a custom problem (no library key) has no saved link yet; its Get action still reaches Ali through Exchange.
 */
export const BLUEPRINT_DAYS = 90;
export const BLUEPRINT_TOKEN = /^[A-Za-z0-9_-]{32}$/;
const DAY_MS = 24 * 60 * 60 * 1000;
const LEDGER_REFUSALS: ReadonlySet<string> = new Set(['already_sent', 'in_flight', 'duplicate_natural_key']);

const blankToUndefined = (v: unknown): unknown => (typeof v === 'string' && v.trim() === '' ? undefined : v);

export const BLUEPRINT_BODY = z.object({
  key: z.string().trim().min(1).max(120),
  inputs: RETURN_INPUTS.optional(),
  name: z.preprocess(blankToUndefined, z.string().trim().min(1).max(120).optional()),
  email: z.preprocess(blankToUndefined, z.string().trim().toLowerCase().email().max(255).optional()),
}).strict().refine((b) => !b.email || Boolean(b.name), { path: ['name'], message: 'A name goes with the email' });
export type BlueprintBody = z.infer<typeof BLUEPRINT_BODY>;

/** What the visitor is told about the email. The logs carry why one did not go. */
export type BlueprintEmailState = 'none' | 'sent' | 'not_sent';

export type SaveResult =
  | { status: 'no_session' | 'no_answer' | 'not_offered' }
  | { status: 'saved'; token: string; expiresAt: Date; email: BlueprintEmailState };

export interface SavedBlueprint { industryName: string | null; selected: SelectedOpportunity; expiresAt: Date }

export interface BlueprintRow { profile: unknown; selected_key: string | null; inputs: unknown; blueprint_expires_at: Date | null }

export interface BlueprintStore {
  /** Set the token and expiry unless the session holds a live one; returns whichever token is live afterwards. */
  claimToken(sessionId: string, v: { token: string; expiresAt: Date; now: Date }): Promise<{ token: string; expiresAt: Date }>;
  findByToken(token: string): Promise<BlueprintRow | null>;
  /** Remember the lead on the session; keeps the first lead if one is already set. */
  linkLead(sessionId: string, leadId: number): Promise<void>;
}

export const sequelizeBlueprintStore: BlueprintStore = {
  async claimToken(sessionId, v) {
    await ConnectSession.update(
      { blueprint_token: v.token, blueprint_expires_at: v.expiresAt },
      { where: { id: sessionId, [Op.or]: [{ blueprint_token: null }, { blueprint_expires_at: null }, { blueprint_expires_at: { [Op.lte]: v.now } }] } },
    );
    const m = await ConnectSession.findByPk(sessionId, { attributes: ['blueprint_token', 'blueprint_expires_at'] });
    if (!m?.blueprint_token || !m.blueprint_expires_at) throw Object.assign(new Error('Blueprint token not stored'), { errorClass: 'ContractViolation' });
    return { token: m.blueprint_token, expiresAt: m.blueprint_expires_at };
  },
  async findByToken(token) {
    const m = await ConnectSession.findOne({ where: { blueprint_token: token }, attributes: ['profile', 'selected_key', 'inputs', 'blueprint_expires_at'] });
    return m ? { profile: m.profile, selected_key: m.selected_key, inputs: m.inputs, blueprint_expires_at: m.blueprint_expires_at } : null;
  },
  async linkLead(sessionId, leadId) {
    await ConnectSession.update({ lead_id: leadId }, { where: { id: sessionId, lead_id: null } });
  },
};

export interface BlueprintDeps {
  answers?: AnswerDeps;
  sessions: SessionDeps;
  sourceById: LeadSourceStore['findById'];
  store: BlueprintStore;
  bridge?: BridgeDeps;
  send: (input: SendFirstContactAsAliInput) => Promise<SendReplyAsAliOutcome>;
  now: () => Date;
  token: () => string;
  /** The public site, e.g. https://enterprise.colaberry.ai; the emailed link is built on it. */
  baseUrl: string;
  /** SC8.2: one Activity summary of the visit's taps for the linked lead. Never throws. */
  summarizeTaps?: (sessionId: string, correlationId: string) => Promise<void>;
}

export const blueprintPath = (token: string): string => `/ali/b/${token}`;

export const defaultBlueprintDeps = (env: NodeJS.ProcessEnv = process.env): BlueprintDeps => ({
  sessions: { sessions: sequelizeSessionStore, sources: { store: sequelizeLeadSourceStore, now: () => new Date(), code: () => '' } },
  sourceById: (id) => sequelizeLeadSourceStore.findById(id),
  store: sequelizeBlueprintStore,
  send: sendFirstContactAsAli,
  now: () => new Date(),
  token: () => randomBytes(24).toString('base64url'),
  baseUrl: (env.PUBLIC_APP_URL || 'https://enterprise.colaberry.ai').replace(/\/+$/, ''),
  summarizeTaps: (sessionId, correlationId) => summarizeVisitForLead(sessionId, correlationId),
});

const errorClassOf = (err: unknown): string => (err as { errorClass?: string })?.errorClass || (err as Error)?.name || 'UnknownError';

export async function saveBlueprint(sessionId: string, body: BlueprintBody, correlationId: string, deps: BlueprintDeps): Promise<SaveResult> {
  const picked = await selectOpportunity(sessionId, { key: body.key, inputs: body.inputs }, deps.answers);
  if (picked.status !== 'ok') return { status: picked.status };
  const session = await getSession(sessionId, deps.sessions);
  if (!session) return { status: 'no_session' };

  const now = deps.now();
  const live = await deps.store.claimToken(session.id, { token: deps.token(), expiresAt: new Date(now.getTime() + BLUEPRINT_DAYS * DAY_MS), now });
  logConnect({ level: 'info', event: 'synapse_connect_blueprint_saved', correlationId, outcome: 'success', context: { session_id: session.id, key: picked.selected.key, with_email: Boolean(body.email) } });
  if (!body.email || !body.name) return { status: 'saved', ...live, email: 'none' };

  const email = await emailTheLink(session, body as BlueprintBody & { email: string; name: string }, picked.selected.title, live.token, correlationId, deps);
  return { status: 'saved', ...live, email };
}

async function emailTheLink(
  session: { id: string; field_lead_source_id: string }, body: { email: string; name: string }, title: string, token: string,
  correlationId: string, deps: BlueprintDeps,
): Promise<BlueprintEmailState> {
  const source = await deps.sourceById(session.field_lead_source_id);
  if (!source) {
    logConnect({ level: 'error', event: 'synapse_connect_blueprint_email_failed', correlationId, outcome: 'failure', errorClass: 'ContractViolation', context: { session_id: session.id, reason: 'field_source_missing' } });
    return 'not_sent';
  }
  const lead = await bridgeToLead({
    method: 'card_blueprint', name: body.name, email: body.email, interest_area: 'ai_for_business', message: '', consent_contact: false,
    fieldSource: { id: source.id, slug: source.slug, lead_source_id: source.lead_source_id }, visitorId: null, correlationId,
  }, deps.bridge);
  if (lead.outcome === 'refused') return 'not_sent';
  await deps.store.linkLead(session.id, lead.leadId);
  await deps.summarizeTaps?.(session.id, correlationId);

  const businessEventId = `synapse-connect-blueprint-${token}`;
  try {
    const message = buildBlueprintEmail({ name: body.name, title, url: `${deps.baseUrl}${blueprintPath(token)}` });
    // sendableBody, not the bare body: the link to enterprise.colaberry.ai reads as an existing signature, so the sender
    // would otherwise append none and the email would go out unsigned (found in SC6.2; live since Release 2).
    const sent = await deps.send({ recipient: body.email, subject: message.subject, body: sendableBody(message), businessEventId, correlationId, tag: 'synapse-connect-blueprint' });
    if (sent.outcome === 'failed') {
      logConnect({ level: 'error', event: 'synapse_connect_blueprint_email_failed', correlationId, outcome: 'failure', errorClass: sent.errorClass || 'UpstreamUnavailable', context: { session_id: session.id, lead_id: lead.leadId } });
      return 'not_sent';
    }
    // A ledger refusal (already_sent, in_flight, duplicate_natural_key) means this link's one email is already claimed,
    // so the visitor has it or is about to. Every other skip (kill switch, dev, Mandrill unset) sent nothing.
    const delivered = sent.outcome === 'sent' || LEDGER_REFUSALS.has(sent.reason);
    logConnect({
      level: delivered ? 'info' : 'warn', event: delivered ? 'synapse_connect_blueprint_email_sent' : 'synapse_connect_blueprint_email_skipped',
      correlationId, outcome: delivered ? 'success' : 'partial', context: { session_id: session.id, lead_id: lead.leadId, result: sent.outcome, reason: sent.outcome === 'skipped' ? sent.reason : null },
    });
    return delivered ? 'sent' : 'not_sent';
  } catch (err) {
    logConnect({ level: 'error', event: 'synapse_connect_blueprint_email_failed', correlationId, outcome: 'failure', errorClass: errorClassOf(err), context: { session_id: session.id, lead_id: lead.leadId } });
    return 'not_sent';
  }
}

/** The saved blueprint for a link, or null when the token is malformed, unknown, lapsed or its stored data unreadable. */
export async function readBlueprint(token: string, deps: Pick<BlueprintDeps, 'store' | 'now'>): Promise<SavedBlueprint | null> {
  if (!BLUEPRINT_TOKEN.test(token)) return null;
  const row = await deps.store.findByToken(token);
  if (!row?.selected_key || !row.blueprint_expires_at || row.blueprint_expires_at.getTime() <= deps.now().getTime()) return null;
  const inputs = RETURN_INPUTS.safeParse(row.inputs);
  const selected = inputs.success ? selectedFor(row.selected_key, inputs.data) : null;
  if (!selected) return null;
  const profile = EXPRESS_RESULT.safeParse(row.profile);
  return { industryName: profile.success ? publicProfile(profile.data).industry_name : null, selected, expiresAt: row.blueprint_expires_at };
}
