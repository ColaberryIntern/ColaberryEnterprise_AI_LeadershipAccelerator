import { z } from 'zod';
import { ConnectSession } from '../../models/synapseConnectModels';
import { bridgeToLead, type BridgeDeps, type BridgeFieldSource } from './connectLeadBridge';
import { getSession, type SessionDeps, sequelizeSessionStore } from './connectSessionService';
import { sequelizeLeadSourceStore, type LeadSourceStore } from './leadSourceStore';
import { summarizeVisitForLead } from './connectEvents';

/**
 * Exchange on Ali's public card (SC2.2a, kit PC-9 and LD-1): the only place a visitor shares their details, and only
 * when they tap Exchange. Every panel's inquiry action ("Invite Ali to speak", "Design training for my team", ...) opens
 * the same sheet with its interest already picked, so there is one way in and one way to a Lead: connectLeadBridge
 * with arrival method card_exchange.
 *
 * - The visitor's session names the field source (the QR they scanned, or the printed-card default), so the lead is
 *   attributed to where Ali met them. The session then remembers the lead (first one wins; never overwritten).
 * - The updates box is separate and unticked: it alone sets consent_contact. Follow-up about their own request does
 *   not depend on it (PC-9).
 * - No phone: a public form that collects a phone must ask permission to use it (consent/__tests__/
 *   everyPhoneFormAsksPermission.test.ts) and record it. Exchange takes email only until that consent path is wired;
 *   the strict body refuses a phone with 400 rather than store one without permission.
 * - Interests: the first picked is the primary (interest_area); all of them ride on the activity. Never written to
 *   recommended_offer / secondary_offers (R0 gap N3).
 *
 * Failure-first: (1) bad input never reaches here (the route validates EXCHANGE_BODY first); an unknown or malformed
 * session answers `no_session`; a bridge refusal answers `refused`. (2) No retry here: the visitor taps again, and a
 * retried request with the same correlation id adds no second activity (the bridge's guard); the same email twice is
 * one lead. (3) A database error propagates to the route, which answers a plain 500 and logs the class. (4) Not
 * handled: a field source deleted after the session opened (answers `no_session`; sources are never deleted today).
 */
export const INTERESTS = ['ai_for_business', 'fde', 'speaking', 'training', 'partnership', 'staying_connected'] as const;
export type ExchangeInterest = typeof INTERESTS[number];

const blankToUndefined = (v: unknown): unknown => (typeof v === 'string' && v.trim() === '' ? undefined : v);
const optional = <T extends z.ZodTypeAny>(schema: T) => z.preprocess(blankToUndefined, schema.optional());

/** A public profile or company page on linkedin.com, https only. */
export const LINKEDIN_URL = /^https:\/\/([a-z]{2,3}\.)?linkedin\.com\/(in|company)\/[A-Za-z0-9_%-]{2,100}\/?$/i;

export const EXCHANGE_BODY = z.object({
  name: z.string().trim().min(1).max(120),
  email: z.string().trim().toLowerCase().email().max(255),
  company: optional(z.string().trim().max(160)),
  title: optional(z.string().trim().max(120)),
  linkedin_url: optional(z.string().trim().max(300).regex(LINKEDIN_URL)),
  interests: z.array(z.enum(INTERESTS)).min(1).max(INTERESTS.length)
    .refine((list) => new Set(list).size === list.length, 'Each interest once'),
  updates: z.boolean(),
  message: optional(z.string().trim().max(1000)),
}).strict();
export type ExchangeBody = z.infer<typeof EXCHANGE_BODY>;

export type ExchangeResult =
  | { status: 'shared'; leadId: number; outcome: 'created' | 'attached' }
  | { status: 'no_session' }
  | { status: 'refused'; reason: string };

export interface ExchangeDeps {
  sessions: Pick<SessionDeps, 'sessions' | 'sources'>;
  sourceById: LeadSourceStore['findById'];
  bridge?: BridgeDeps;
  /** Remember the lead on the session; keeps the first lead if one is already set. */
  linkSession: (sessionId: string, leadId: number) => Promise<void>;
  /** SC8.2: one Activity summary of the visit's taps for the linked lead. Never throws. */
  summarizeTaps?: (sessionId: string, correlationId: string) => Promise<void>;
}

const defaults: ExchangeDeps = {
  sessions: {
    sessions: sequelizeSessionStore,
    sources: { store: sequelizeLeadSourceStore, now: () => new Date(), code: () => '' },
  },
  sourceById: (id) => sequelizeLeadSourceStore.findById(id),
  linkSession: async (sessionId, leadId) => {
    await ConnectSession.update({ lead_id: leadId }, { where: { id: sessionId, lead_id: null } });
  },
  summarizeTaps: (sessionId, correlationId) => summarizeVisitForLead(sessionId, correlationId),
};

export async function submitExchange(
  sessionId: string, body: ExchangeBody, correlationId: string, deps: ExchangeDeps = defaults,
): Promise<ExchangeResult> {
  const session = await getSession(sessionId, deps.sessions as SessionDeps);
  if (!session) return { status: 'no_session' };
  const source = await deps.sourceById(session.field_lead_source_id);
  if (!source) return { status: 'no_session' };
  const fieldSource: BridgeFieldSource = { id: source.id, slug: source.slug, lead_source_id: source.lead_source_id };

  const result = await bridgeToLead({
    method: 'card_exchange',
    name: body.name,
    email: body.email,
    company: body.company,
    title: body.title,
    linkedin_url: body.linkedin_url,
    interest_area: body.interests[0],
    interests: body.interests,
    message: body.message,
    consent_contact: body.updates,
    fieldSource,
    visitorId: null,
    correlationId,
  }, deps.bridge);

  if (result.outcome === 'refused') return { status: 'refused', reason: result.reason };
  await deps.linkSession(session.id, result.leadId);
  await deps.summarizeTaps?.(session.id, correlationId);
  return { status: 'shared', leadId: result.leadId, outcome: result.outcome };
}
