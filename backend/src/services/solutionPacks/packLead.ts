import { z } from 'zod';
import { bridgeToLead, type BridgeDeps } from '../synapseConnect/connectLeadBridge';
import { getSession, type SessionDeps } from '../synapseConnect/connectSessionService';
import type { LeadSourceStore } from '../synapseConnect/leadSourceStore';
import { packPath } from './packUrls';
import type { SolutionPackRow } from './packSchema';
import { SEQ_LEAD_SHARED, type DemoStore } from './packDemoStore';

/**
 * "Send me this" after the demo (SP1.2): OPTIONAL, and the only place a try-it visitor shares who they are.
 *
 * - One way to a Lead: connectLeadBridge (arrival method pack_demo), attributed to the field source of the visit,
 *   which is the code they scanned (or the printed-card default when they came without one).
 * - Email only, like the card's Exchange: a public form that takes a phone must record phone permission
 *   (consent/__tests__/everyPhoneFormAsksPermission.test.ts), and that path is not wired here. The strict body refuses
 *   a phone with 400 rather than store one without permission.
 * - The consent line must be ticked (consent: true); it sets consent_contact.
 *
 * Idempotent: a session that already has a lead answers that lead again without a second bridge call (a double tap,
 * a retried request). The bridge itself also attaches a repeat email to the same lead. pack_lead_shared is one event
 * per session (fixed seq).
 * Failure modes: unknown session (no_session, 404); bridge refusal (refused, 400); a database error propagates (500).
 */
export const SHARE_BODY = z.object({
  name: z.string().trim().min(1).max(120),
  email: z.string().trim().toLowerCase().email().max(255),
  consent: z.literal(true),
}).strict();
export type ShareBody = z.infer<typeof SHARE_BODY>;

export type ShareResult =
  | { status: 'no_session' }
  | { status: 'refused'; reason: string }
  | { status: 'shared'; leadId: number; replay: boolean };

export interface ShareDeps {
  sessions: SessionDeps;
  sourceById: LeadSourceStore['findById'];
  store: Pick<DemoStore, 'linkLead' | 'leadOf' | 'recordEvent'>;
  bridge?: BridgeDeps;
}

export async function sharePackLead(
  pack: SolutionPackRow, sessionId: string, body: ShareBody, business: string | null, correlationId: string, deps: ShareDeps,
): Promise<ShareResult> {
  const session = await getSession(sessionId, deps.sessions);
  if (!session) return { status: 'no_session' };
  const already = await deps.store.leadOf(session.id);
  if (already) return { status: 'shared', leadId: already, replay: true };
  const source = await deps.sourceById(session.field_lead_source_id);
  if (!source) return { status: 'no_session' };

  const result = await bridgeToLead({
    method: 'pack_demo',
    name: body.name,
    email: body.email,
    company: business ?? undefined,
    interest_area: `solution_pack:${pack.slug}`.slice(0, 100),
    interests: [`solution_pack:${pack.slug}`],
    message: `Tried the ${pack.names.card_label} demo.`,
    consent_contact: body.consent,
    fieldSource: { id: source.id, slug: source.slug, lead_source_id: source.lead_source_id },
    visitorId: null,
    pageUrl: packPath(pack.slug),
    correlationId,
  }, deps.bridge);
  if (result.outcome === 'refused') return { status: 'refused', reason: result.reason };

  const linked = await deps.store.linkLead(session.id, result.leadId);
  await deps.store.recordEvent(session.id, SEQ_LEAD_SHARED, 'pack_lead_shared', pack.slug, correlationId);
  return { status: 'shared', leadId: linked ?? result.leadId, replay: false };
}
