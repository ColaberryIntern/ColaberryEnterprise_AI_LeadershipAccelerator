import { z } from 'zod';
import { FieldLeadSource } from '../../models/synapseConnectModels';
import { CONNECT_LEAD_SOURCE } from './connectLeadBridge';

/**
 * Where Ali met a lead, for Admin leads (SC2.3, kit LS-4; R0_DESIGN_NOTE.md section 3, "In Admin").
 *
 * A Connect lead carries its field source as `source = 'synapse_connect'` plus `utm_campaign = <field source slug>`
 * (connectLeadBridge.buildLeadInput), and the arrival method in `form_type`. This module reads those back: the filter
 * options for the leads list, and the source name, kind, date and arrival label for one lead. Read only.
 *
 * Failure-first: a missing field source row (renamed or never seeded) yields the slug alone, never an error, so a lead
 * page always loads; a database error propagates to the route, which answers its usual 500. Leads from any other
 * source get null and are otherwise untouched.
 */
export const FIELD_SOURCE_SLUG = /^[a-z0-9][a-z0-9-]{0,159}$/;
export const fieldSourceParam = z.string().trim().toLowerCase().regex(FIELD_SOURCE_SLUG);

export const ARRIVAL_LABEL: Readonly<Record<string, string>> = {
  card_exchange: 'Exchanged on the card',
  card_blueprint: 'Asked for a blueprint',
  captured_card: 'Captured by Ali (card photo)',
  captured_voice: 'Captured by Ali (voice note)',
  card_handoff: 'Came through the card to the demo pilot',
};

export interface FieldSourceOption { slug: string; name: string; kind: string; starts_on: string | null }
export interface LeadFieldSource extends FieldSourceOption { arrival: string; known: boolean }

interface LeadLike { source?: string | null; utm_campaign?: string | null; form_type?: string | null }

export interface FieldSourceReader {
  list: (limit: number) => Promise<FieldSourceOption[]>;
  bySlug: (slug: string) => Promise<FieldSourceOption | null>;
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
};

export const FIELD_SOURCE_OPTIONS_LIMIT = 200;

/** Newest first, for the leads page's "Where Ali met them" dropdown. */
export async function listFieldSourceOptions(reader: FieldSourceReader = sequelizeFieldSourceReader): Promise<FieldSourceOption[]> {
  return reader.list(FIELD_SOURCE_OPTIONS_LIMIT);
}

/** The field source of one lead, or null for a lead that did not come through Synapse Connect. */
export async function fieldSourceForLead(lead: LeadLike, reader: FieldSourceReader = sequelizeFieldSourceReader): Promise<LeadFieldSource | null> {
  if (lead.source !== CONNECT_LEAD_SOURCE) return null;
  const slug = (lead.utm_campaign ?? '').trim();
  const arrival = ARRIVAL_LABEL[lead.form_type ?? ''] ?? 'Synapse Connect';
  if (!FIELD_SOURCE_SLUG.test(slug)) return { slug, name: 'Unknown source', kind: 'unknown', starts_on: null, arrival, known: false };
  const row = await reader.bySlug(slug);
  return row ? { ...row, arrival, known: true } : { slug, name: slug, kind: 'unknown', starts_on: null, arrival, known: false };
}
