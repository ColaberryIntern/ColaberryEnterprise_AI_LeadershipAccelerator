import { col, fn, where } from 'sequelize';
import type { LeadInput } from '../leadService';
import { logConnect } from './connectLog';

/**
 * connectLeadBridge (SC2.2): the ONLY place Synapse Connect turns a person into a Lead. R0_DESIGN_NOTE.md section 2.
 *
 * 1. Validate the LeadInput with leadSchema (phone optional; never publicLeadSchema, which is reserved for
 *    POST /api/leads). A failure is returned as `refused` with the offending field names, so the caller keeps the
 *    contact and flags it instead of losing it. Nothing is thrown for bad input.
 * 2. Look the person up first: LOWER(email), then normalized phone (findLeadByNormalizedPhone). A match is ATTACHED:
 *    createLead is not called, so an existing lead from another source is never re-enrolled in the warm-nurture
 *    campaign by this call (gap N2). One activity records the Connect touch on that lead.
 * 3. No match: createLead with source `synapse_connect` (in EXTERNAL_SOURCES, so no auto-enrollment), then, on a NEW
 *    lead only, the ingest-precedent stamps (leadIngestionService): source_id, entry_point_id, visitor_id, industry
 *    and linkedin_url when stated. A race where createLead itself finds a duplicate is treated as attached and stamps nothing.
 * Interests are never written to recommended_offer / secondary_offers (the offer router owns those); the primary one
 * rides in interest_area, the full list stays on connect_contacts.
 *
 * Never imports services/enterpriseIntake/: no intake row, no sequence enrollment, no email from here.
 *
 * Failure-first: (1) a database error propagates to the caller (the capture flow retries the contact later; the
 * contact row is the durable record). (2) No retry here. (3) Recovery: re-running is safe: the lookup attaches to the
 * lead the first run made, and the same correlation id adds no second activity. (4) Handled: invalid input, existing by email, existing by phone, the createLead race, a
 * missing registry entry point (lead still made, stamps skipped, warned). Not handled: a lead deleted between lookup
 * and activity write (the error propagates).
 */
export const CONNECT_LEAD_SOURCE = 'synapse_connect';
export const REGISTRY_SOURCE_SLUG = 'synapse-connect';
export const ARRIVAL_METHODS = ['card_exchange', 'card_blueprint', 'card_signup', 'captured_card', 'captured_voice', 'pack_demo'] as const;
export type ArrivalMethod = typeof ARRIVAL_METHODS[number];

export interface BridgeFieldSource { id: string; slug: string; lead_source_id: string | null }

export interface BridgeInput {
  method: ArrivalMethod;
  name: string;
  email: string;
  phone?: string;
  company?: string;
  title?: string;
  company_size?: string;
  industry?: string;
  /** The primary offering, e.g. `enterprise`. */
  interest_area: string;
  /** Every interest the visitor picked (SC2.2a); recorded on the activity, never on recommended_offer. */
  interests?: string[];
  /** A validated LinkedIn profile URL (SC2.2a); stamped on a NEW lead only, never over an existing value. */
  linkedin_url?: string;
  /** The visitor's own words; '' for anything Ali captured (never his private note). */
  message?: string;
  /** Only from the visitor's updates box; always false for a capture. */
  consent_contact: boolean;
  fieldSource: BridgeFieldSource;
  /** leads.visitor_id is a UUID (Lead.ts), so this is a string; every caller passes null today (SC8.2, F9). */
  visitorId?: string | null;
  /** SP1.2: the page the visitor shared from (a Solution Pack's try-it page); default '/ali'. */
  pageUrl?: string;
  correlationId: string;
}

export type BridgeResult =
  | { outcome: 'created'; leadId: number }
  | { outcome: 'attached'; leadId: number; matchedBy: 'email' | 'phone' | 'create_race' }
  | { outcome: 'refused'; reason: string };

interface LeadLike { id: number; update?: (values: Record<string, unknown>) => Promise<unknown> }

export interface BridgeDeps {
  findByEmail: (email: string) => Promise<LeadLike | null>;
  findByPhone: (phone: string) => Promise<LeadLike | null>;
  createLead: (input: LeadInput) => Promise<{ lead: LeadLike; isDuplicate: boolean }>;
  entryPointFor: (registrySourceId: string | null, method: ArrivalMethod) => Promise<{ sourceId: string; entryPointId: string } | null>;
  logActivity: (params: { lead_id: number; type: string; subject?: string; metadata?: Record<string, unknown> }) => Promise<unknown>;
  /** True when this lead already has the Connect activity for this correlation id (a retried call). */
  activityExists: (leadId: number, correlationId: string) => Promise<boolean>;
}

/** The LeadInput for one arrival, per the field table in R0_DESIGN_NOTE.md section 2. Pure. */
export function buildLeadInput(input: BridgeInput): Record<string, unknown> {
  const captured = input.method === 'captured_card' || input.method === 'captured_voice';
  // SP1.2: a Solution Pack demo arrives from a scanned flyer or code, not a handed-over card.
  const pack = input.method === 'pack_demo';
  return {
    name: input.name.trim(),
    email: input.email.trim().toLowerCase(),
    phone: (input.phone ?? '').trim(),
    company: (input.company ?? '').trim(),
    title: (input.title ?? '').trim(),
    company_size: (input.company_size ?? '').trim(),
    source: CONNECT_LEAD_SOURCE,
    form_type: input.method,
    utm_source: pack ? 'solution_pack' : 'business_card',
    utm_medium: pack ? 'qr' : 'in_person',
    utm_campaign: input.fieldSource.slug,
    interest_area: input.interest_area,
    message: captured ? '' : (input.message ?? '').trim(),
    consent_contact: captured ? false : input.consent_contact === true,
    page_url: captured ? '' : (input.pageUrl ?? '/ali'),
  };
}

async function defaultDeps(): Promise<BridgeDeps> {
  const [{ default: Lead }, leadService, { logActivity }, { default: LeadSource }, { default: EntryPoint }, { default: Activity }] = await Promise.all([
    import('../../models/Lead'), import('../leadService'), import('../activityService'),
    import('../../models/LeadSource'), import('../../models/EntryPoint'), import('../../models/Activity'),
  ]);
  return {
    findByEmail: (email) => Lead.findOne({ where: where(fn('LOWER', col('email')), email) }) as Promise<LeadLike | null>,
    findByPhone: (phone) => leadService.findLeadByNormalizedPhone(phone),
    createLead: (data) => leadService.createLead(data) as Promise<{ lead: LeadLike; isDuplicate: boolean }>,
    entryPointFor: async (registrySourceId, method) => {
      const sourceId = registrySourceId
        ?? ((await LeadSource.findOne({ where: { slug: REGISTRY_SOURCE_SLUG }, attributes: ['id'] })) as { id?: string } | null)?.id
        ?? null;
      if (!sourceId) return null;
      const entry = (await EntryPoint.findOne({ where: { source_id: sourceId, slug: method }, attributes: ['id'] })) as { id?: string } | null;
      return entry?.id ? { sourceId, entryPointId: entry.id } : null;
    },
    logActivity: (params) => logActivity(params),
    activityExists: async (leadId, correlationId) => Boolean(await Activity.findOne({
      // `as never`: Sequelize's WhereOptions type does not model a nested JSONB containment filter on metadata; the query itself is valid Postgres JSONB matching, exercised by the retried-call case in synapseConnectBridge.integration.test.ts (CI integration tier; it does not run without a database).
      where: { lead_id: leadId, metadata: { subtype: 'synapse_connect', correlation_id: correlationId } } as never,
      attributes: ['id'],
    })),
  };
}

function activity(leadId: number, input: BridgeInput, outcome: 'created' | 'attached', matchedBy?: string) {
  return {
    lead_id: leadId,
    type: 'system',
    subject: `Synapse Connect: ${input.method.replace('_', ' ')} (${input.fieldSource.slug})`,
    metadata: {
      subtype: 'synapse_connect', method: input.method, outcome, matched_by: matchedBy ?? null,
      field_lead_source_id: input.fieldSource.id, field_lead_source_slug: input.fieldSource.slug,
      interest_area: input.interest_area, interests: input.interests ?? [input.interest_area], correlation_id: input.correlationId,
    },
  };
}

/** Idempotent activity: a retried call (same correlation id) adds no second row; a new visit (new id) does. */
async function record(d: BridgeDeps, leadId: number, input: BridgeInput, outcome: 'created' | 'attached', matchedBy?: string): Promise<boolean> {
  if (await d.activityExists(leadId, input.correlationId)) return false;
  await d.logActivity(activity(leadId, input, outcome, matchedBy));
  return true;
}

export async function bridgeToLead(input: BridgeInput, deps?: BridgeDeps): Promise<BridgeResult> {
  const { leadSchema } = await import('../leadService');
  const parsed = leadSchema.safeParse(buildLeadInput(input));
  if (!parsed.success) {
    const fields = [...new Set(parsed.error.issues.map((i) => String(i.path[0] ?? '')).filter(Boolean))].sort();
    const reason = `invalid: ${fields.join(', ') || 'input'}`;
    // Field names only: never the values (an email or phone is personal data).
    logConnect({ level: 'warn', event: 'synapse_connect_lead_refused', correlationId: input.correlationId, outcome: 'failure', errorClass: 'ValidationError', context: { method: input.method, fields } });
    return { outcome: 'refused', reason };
  }
  const data = parsed.data;
  const d = deps ?? await defaultDeps();

  const byEmail = await d.findByEmail(data.email);
  const existing = byEmail ?? (data.phone ? await d.findByPhone(data.phone) : null);
  if (existing) {
    const matchedBy = byEmail ? 'email' : 'phone';
    await record(d, existing.id, input, 'attached', matchedBy);
    logConnect({ level: 'info', event: 'synapse_connect_lead_attached', correlationId: input.correlationId, outcome: 'success', context: { lead_id: existing.id, matched_by: matchedBy, method: input.method } });
    return { outcome: 'attached', leadId: existing.id, matchedBy };
  }

  const { lead, isDuplicate } = await d.createLead(data);
  if (isDuplicate) {
    await record(d, lead.id, input, 'attached', 'create_race');
    logConnect({ level: 'info', event: 'synapse_connect_lead_attached', correlationId: input.correlationId, outcome: 'success', context: { lead_id: lead.id, matched_by: 'create_race', method: input.method } });
    return { outcome: 'attached', leadId: lead.id, matchedBy: 'create_race' };
  }

  const stamps: Record<string, unknown> = {};
  const entry = await d.entryPointFor(input.fieldSource.lead_source_id, input.method);
  if (entry) { stamps.source_id = entry.sourceId; stamps.entry_point_id = entry.entryPointId; }
  else logConnect({ level: 'warn', event: 'synapse_connect_entry_point_missing', correlationId: input.correlationId, outcome: 'partial', context: { method: input.method } });
  if (input.visitorId) stamps.visitor_id = input.visitorId;
  if (input.industry?.trim()) stamps.industry = input.industry.trim().slice(0, 100);
  if (input.linkedin_url?.trim()) stamps.linkedin_url = input.linkedin_url.trim();
  if (Object.keys(stamps).length > 0 && lead.update) await lead.update(stamps);

  await record(d, lead.id, input, 'created');
  logConnect({ level: 'info', event: 'synapse_connect_lead_created', correlationId: input.correlationId, outcome: 'success', context: { lead_id: lead.id, method: input.method, stamped: Object.keys(stamps) } });
  return { outcome: 'created', leadId: lead.id };
}
