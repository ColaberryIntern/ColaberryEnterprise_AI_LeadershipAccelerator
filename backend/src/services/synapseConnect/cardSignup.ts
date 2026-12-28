import { z } from 'zod';
import { QueryTypes } from 'sequelize';
import { sequelize } from '../../config/database';
import { ConnectSession } from '../../models/synapseConnectModels';
import { bridgeToLead, type BridgeDeps, type BridgeFieldSource } from './connectLeadBridge';
import { getSession, type SessionDeps, sequelizeSessionStore } from './connectSessionService';
import { sequelizeLeadSourceStore, type LeadSourceStore } from './leadSourceStore';
import { summarizeVisitForLead } from './connectEvents';
import { logConnect } from './connectLog';

/**
 * Quick signup on Ali's card (SC8.3, R5_DESIGN_NOTE.md D1): a name and an email make a Lead, an enterprise account and
 * exactly one email, a 15-minute sign-in link. The account is joined to the visit only after that person signs in and
 * claims it (claimCardSession), so typing someone else's email never puts a visit on their account.
 *
 * Order (each step existing code): (1) connectLeadBridge with method card_signup, then the session remembers the lead
 * and the typed email (lowercased); (2) registerManager as an enterprise customer with signIn (quiet account creation),
 * sendWelcome false (no business welcome, no 30-day link) and crmSync false (no GHL push: a card signup is not an
 * Explorer sign-up and must not reach outbound AI calling); (3) requestMagicLink with a fresh 15-minute token, landing
 * on /portal/client/card/<session id> (a path segment: safeNextPath accepts no query string).
 *
 * Failure-first: (1) a bridge refusal stops everything ("Check your details"); (2) registerManager failing after the lead
 * exists answers account_failed, the lead stays (as Exchange's does) and a retry is idempotent on lower(email); (3) the
 * email failing answers email_failed, logged with its class, and a retry mints a fresh link (the previous one stops
 * working). No retry inside: the visitor taps again; the route's Exchange limits bound it. Not handled here: the
 * draft intake (SC9.1) and the page that claims (SC8.4).
 */
export const SIGNUP_LINK_TTL_MS = 15 * 60 * 1000;
export const signupLandingPath = (sessionId: string): string => `/portal/client/card/${sessionId}`;

const blankToUndefined = (v: unknown): unknown => (typeof v === 'string' && v.trim() === '' ? undefined : v);

/** Exchange's limits for the same fields (cardExchange.ts EXCHANGE_BODY). */
export const SIGNUP_BODY = z.object({
  name: z.string().trim().min(1).max(120),
  email: z.string().trim().toLowerCase().email().max(255),
  company: z.preprocess(blankToUndefined, z.string().trim().max(160).optional()),
}).strict();
export type SignupBody = z.infer<typeof SIGNUP_BODY>;

export type SignupResult =
  | { status: 'sent'; leadId: number; outcome: 'created' | 'attached' }
  | { status: 'no_session' }
  | { status: 'refused'; reason: string }
  | { status: 'account_failed'; leadId: number }
  | { status: 'email_failed'; leadId: number };

type RegisterManager = typeof import('../orgService').registerManager;
type RequestMagicLink = typeof import('../participantService').requestMagicLink;

export interface SignupDeps {
  sessions: Pick<SessionDeps, 'sessions' | 'sources'>;
  sourceById: LeadSourceStore['findById'];
  bridge?: BridgeDeps;
  /** Remember the lead (first one wins) and the typed email (latest wins, only while the visit is unclaimed). */
  linkSignup: (sessionId: string, leadId: number, email: string) => Promise<void>;
  registerManager: (input: Parameters<RegisterManager>[0]) => Promise<{ organization: { name: string } }>;
  requestMagicLink: (email: string, next: string, opts: Parameters<RequestMagicLink>[2]) => Promise<{ success: boolean }>;
  summarizeTaps?: (sessionId: string, correlationId: string) => Promise<void>;
}

/** The production wiring; exported so the integration test can replace only the account and email boundaries. */
export const defaultSignupDeps: SignupDeps = {
  sessions: {
    sessions: sequelizeSessionStore,
    sources: { store: sequelizeLeadSourceStore, now: () => new Date(), code: () => '' },
  },
  sourceById: (id) => sequelizeLeadSourceStore.findById(id),
  linkSignup: async (sessionId, leadId, email) => {
    await ConnectSession.update({ lead_id: leadId }, { where: { id: sessionId, lead_id: null } });
    await ConnectSession.update({ signup_email: email }, { where: { id: sessionId, enrollment_id: null } });
  },
  registerManager: async (input) => (await import('../orgService')).registerManager(input),
  requestMagicLink: async (email, next, opts) => (await import('../participantService')).requestMagicLink(email, next, opts),
  summarizeTaps: (sessionId, correlationId) => summarizeVisitForLead(sessionId, correlationId),
};

const errorClassOf = (err: unknown): string => (err as { errorClass?: string })?.errorClass || (err as Error)?.name || 'UnknownError';

export async function submitSignup(
  sessionId: string, body: SignupBody, correlationId: string, deps: SignupDeps = defaultSignupDeps,
): Promise<SignupResult> {
  const session = await getSession(sessionId, deps.sessions as SessionDeps);
  if (!session) return { status: 'no_session' };
  const source = await deps.sourceById(session.field_lead_source_id);
  if (!source) return { status: 'no_session' };
  const fieldSource: BridgeFieldSource = { id: source.id, slug: source.slug, lead_source_id: source.lead_source_id };

  const bridged = await bridgeToLead({
    method: 'card_signup',
    name: body.name,
    email: body.email,
    company: body.company,
    interest_area: 'ai_for_business',
    consent_contact: false,
    fieldSource,
    visitorId: null,
    correlationId,
  }, deps.bridge);
  if (bridged.outcome === 'refused') return { status: 'refused', reason: bridged.reason };
  const leadId = bridged.leadId;
  await deps.linkSignup(session.id, leadId, body.email);
  await deps.summarizeTaps?.(session.id, correlationId);

  let orgName: string;
  try {
    const account = await deps.registerManager({
      name: body.name, email: body.email, company: body.company ?? null,
      accountType: 'enterprise_customer', signIn: true, sendWelcome: false, crmSync: false,
    });
    orgName = account.organization.name;
  } catch (err) {
    logConnect({ level: 'error', event: 'synapse_connect_signup_account_failed', correlationId, outcome: 'partial', errorClass: errorClassOf(err), context: { session_id: session.id, lead_id: leadId, message: (err as Error)?.message?.slice(0, 200) } });
    return { status: 'account_failed', leadId };
  }

  try {
    const sent = await deps.requestMagicLink(body.email, signupLandingPath(session.id), { fresh: true, ttlMs: SIGNUP_LINK_TTL_MS, orgName });
    if (!sent.success) {
      logConnect({ level: 'error', event: 'synapse_connect_signup_email_failed', correlationId, outcome: 'partial', errorClass: 'PortalAccessDisabled', context: { session_id: session.id, lead_id: leadId } });
      return { status: 'email_failed', leadId };
    }
  } catch (err) {
    logConnect({ level: 'error', event: 'synapse_connect_signup_email_failed', correlationId, outcome: 'partial', errorClass: errorClassOf(err), context: { session_id: session.id, lead_id: leadId, message: (err as Error)?.message?.slice(0, 200) } });
    return { status: 'email_failed', leadId };
  }
  return { status: 'sent', leadId, outcome: bridged.outcome };
}

// ── The claim, after sign-in ─────────────────────────────────────────────────

export type ClaimResult = 'claimed' | 'already_yours' | 'no_session' | 'other_email' | 'claimed_by_other';

export interface ClaimStore {
  find(sessionId: string): Promise<{ signup_email: string | null; enrollment_id: string | null } | null>;
  /** Set enrollment_id only while unclaimed and only for the matching email; true when one row changed. */
  claim(sessionId: string, enrollmentId: string, email: string): Promise<boolean>;
}

export const sequelizeClaimStore: ClaimStore = {
  async find(sessionId) {
    const row = await ConnectSession.findByPk(sessionId, { attributes: ['signup_email', 'enrollment_id'] });
    return row ? { signup_email: row.signup_email, enrollment_id: row.enrollment_id } : null;
  },
  async claim(sessionId, enrollmentId, email) {
    const rows = await sequelize.query<{ id: string }>(
      `UPDATE connect_sessions SET enrollment_id = :enrollmentId, updated_at = NOW()
        WHERE id = :sessionId AND enrollment_id IS NULL AND signup_email = :email RETURNING id`,
      { replacements: { sessionId, enrollmentId, email }, type: QueryTypes.SELECT },
    );
    return rows.length === 1;
  },
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Join a signup's visit to the signed-in enrollment. Idempotent: claiming your own visit again answers already_yours. */
export async function claimCardSession(sessionId: string, enrollmentId: string, signedInEmail: string, store: ClaimStore = sequelizeClaimStore): Promise<ClaimResult> {
  if (!UUID.test(sessionId)) return 'no_session';
  const id = sessionId.toLowerCase();
  const email = String(signedInEmail || '').trim().toLowerCase();
  const before = await store.find(id);
  if (!before || !before.signup_email) return 'no_session';
  if (before.enrollment_id) return before.enrollment_id === enrollmentId ? 'already_yours' : 'claimed_by_other';
  if (before.signup_email !== email) return 'other_email';
  if (await store.claim(id, enrollmentId, email)) return 'claimed';
  // Lost a race: someone claimed between the read and the update. Answer from what is there now.
  const after = await store.find(id);
  return after?.enrollment_id === enrollmentId ? 'already_yours' : 'claimed_by_other';
}
