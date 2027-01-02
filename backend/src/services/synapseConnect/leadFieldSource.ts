import { z } from 'zod';
import { ConnectSession, FieldLeadSource } from '../../models/synapseConnectModels';
import { FIELD_SOURCE_SLUG } from './fieldSourceSlug';
import { CONNECT_LEAD_SOURCE } from './connectLeadBridge';

/**
 * Where Ali met a lead, for Admin leads (SC2.3, kit LS-4; R0_DESIGN_NOTE.md section 3, "In Admin").
 *
 * A Connect lead carries its field source as `source = 'synapse_connect'` plus `utm_campaign = <field source slug>`
 * (connectLeadBridge.buildLeadInput), and the arrival method in `form_type`. This module reads those back: the filter
 * options for the leads list, and the source name, kind, date and arrival label for one lead. Read only.
 *
 * A person who was already a lead when they exchanged keeps their original source; the card links them through
 * connect_sessions.lead_id instead. For them the lead page shows the source of their most recent card visit, with
 * the arrival "Already a lead, met through the card" (SC2.5).
 *
 * Failure-first: a missing field source row (renamed or never seeded) yields the slug alone, never an error, so a lead
 * page always loads; a database error propagates to the route, which answers its usual 500. Leads from any other
 * source get null and are otherwise untouched.
 */
export { FIELD_SOURCE_SLUG };
export const fieldSourceParam = z.string().trim().toLowerCase().regex(FIELD_SOURCE_SLUG);

export const ARRIVAL_LABEL: Readonly<Record<string, string>> = {
  card_exchange: 'Exchanged on the card',
  card_blueprint: 'Asked for a blueprint',
  card_signup: 'Created an account on the card',
  captured_card: 'Captured by Ali (card photo)',
  captured_voice: 'Captured by Ali (voice note)',
  card_handoff: 'Came through the card to the demo pilot',
  pack_demo: 'Tried a Solution Pack demo',
};
export const MET_AGAIN_LABEL = 'Already a lead, met through the card';

export interface FieldSourceOption { slug: string; name: string; kind: string; starts_on: string | null }
export interface LeadFieldSource extends FieldSourceOption { arrival: string; known: boolean }

interface LeadLike { id?: number | null; source?: string | null; utm_campaign?: string | null; form_type?: string | null }

export interface FieldSourceReader {
  list: (limit: number) => Promise<FieldSourceOption[]>;
  bySlug: (slug: string) => Promise<FieldSourceOption | null>;
  /** The field source of the lead's most recent card visit, or null when no visit links to it. */
  byVisitLead: (leadId: number) => Promise<FieldSourceOption | null>;
}

const pick = (r: FieldLeadSource): FieldSourceOption => ({ slug: r.slug, name: r.name, kind: r.kind, starts_on: r.starts_on ?? null });

export const sequelizeFieldSourceReader: FieldSourceReader = {
  async list(limit) {
    const rows = await FieldLeadSource.findAll({ attributes: ['slug', 'name', 'kind', 'starts_on', 'created_at'], order: [['created_at', 'DESC']], limit });
    return rows.map(pick);
  },
  async bySlug(slug) {
    const row = await FieldLeadSource.findOne({ where: { slug }, attributes: ['slug', 'name', 'kind', 'starts_on'] });
    return row ? pick(row) : null;
  },
  async byVisitLead(leadId) {
    const visit = await ConnectSession.findOne({ where: { lead_id: leadId }, attributes: ['field_lead_source_id', 'created_at'], order: [['created_at', 'DESC']] });
    if (!visit) return null;
    const row = await FieldLeadSource.findByPk(visit.field_lead_source_id, { attributes: ['slug', 'name', 'kind', 'starts_on'] });
    return row ? pick(row) : null;
  },
};

export const FIELD_SOURCE_OPTIONS_LIMIT = 200;

/** Newest first, for the leads page's "Where Ali met them" dropdown. */
export async function listFieldSourceOptions(reader: FieldSourceReader = sequelizeFieldSourceReader): Promise<FieldSourceOption[]> {
  return reader.list(FIELD_SOURCE_OPTIONS_LIMIT);
}

/** The field source of one lead, or null for a lead Ali never met through the card. */
export async function fieldSourceForLead(lead: LeadLike, reader: FieldSourceReader = sequelizeFieldSourceReader): Promise<LeadFieldSource | null> {
  if (lead.source !== CONNECT_LEAD_SOURCE) {
    if (!lead.id || lead.id < 1) return null;
    const met = await reader.byVisitLead(lead.id);
    return met ? { ...met, arrival: MET_AGAIN_LABEL, known: true } : null;
  }
  const slug = (lead.utm_campaign ?? '').trim();
  const arrival = ARRIVAL_LABEL[lead.form_type ?? ''] ?? 'Synapse Connect';
  if (!FIELD_SOURCE_SLUG.test(slug)) return { slug, name: 'Unknown source', kind: 'unknown', starts_on: null, arrival, known: false };
  const row = await reader.bySlug(slug);
  return row ? { ...row, arrival, known: true } : { slug, name: slug, kind: 'unknown', starts_on: null, arrival, known: false };
}
