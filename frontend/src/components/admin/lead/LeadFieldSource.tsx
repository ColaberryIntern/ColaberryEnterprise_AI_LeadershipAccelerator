import React, { useEffect, useState } from 'react';
import api from '../../../utils/api';
import { SectionCard } from '../shell';

/**
 * Where Ali met a lead (SC2.3, kit LS-4). Three small pieces for the Admin leads pages, kept out of those pages
 * because both are over the size ceiling:
 * - useFieldSourceOptions + FieldSourceFilter: the "Where Ali met them" filter (GET /api/admin/leads/field-sources).
 * - FieldSourceBadge: a badge on a Synapse Connect row, named from those options (the slug when the name is unknown);
 *   nothing while the options are empty (switch off).
 * - LeadFieldSourceSection: the lead page card with source name, kind, date and arrival
 *   (GET /api/admin/leads/:id/field-source). Renders nothing for a lead from any other source.
 * All quiet on failure: a missing list hides the filter, a failed lookup hides the card; the rest of the page works.
 * With ENABLE_SYNAPSE_CONNECT off both lookups answer 404 (SC2.5), so the filter, the card and the card form types in
 * the Form dropdown all stay hidden and Admin leads looks as it did before Synapse Connect.
 */
export interface FieldSourceOption { slug: string; name: string; kind: string; starts_on: string | null }
interface LeadFieldSource extends FieldSourceOption { arrival: string; known: boolean }

export const CONNECT_SOURCE = 'synapse_connect';
/** The card's arrival methods (form_type). The leads page lists them in its Form filter only while Synapse Connect is on. */
export const CARD_FORM_TYPES: ReadonlySet<string> = new Set(['card_exchange', 'card_blueprint', 'card_signup', 'captured_card', 'captured_voice']);

const ARRIVAL_SHORT: Record<string, string> = {
  card_exchange: 'exchanged', card_blueprint: 'blueprint', card_signup: 'signed up', captured_card: 'captured by Ali', captured_voice: 'captured by Ali',
};
const KIND_LABEL: Record<string, string> = { event: 'Event', walk: 'Walk', meeting: 'Meeting', standing: 'Printed card', unknown: 'Unknown' };

export function formatSourceDate(d: string | null): string {
  if (!d || !/^\d{4}-\d{2}-\d{2}$/.test(d)) return '';
  const [y, m, day] = d.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, day)).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
}

export function useFieldSourceOptions(): FieldSourceOption[] {
  const [options, setOptions] = useState<FieldSourceOption[]>([]);
  useEffect(() => {
    let live = true;
    api.get<{ field_sources: FieldSourceOption[] }>('/api/admin/leads/field-sources', { quiet: true })
      .then((res) => { if (live) setOptions(res.data.field_sources ?? []); })
      .catch(() => { /* no list (for example a role without access): the filter stays hidden */ });
    return () => { live = false; };
  }, []);
  return options;
}

export function FieldSourceFilter({ value, options, onChange }: { value: string; options: FieldSourceOption[]; onChange: (slug: string) => void }): React.ReactElement | null {
  if (options.length === 0 && !value) return null;
  return (
    <div className="col-md-2">
      <label className="form-label small text-muted" htmlFor="lead-field-source">Where Ali met them</label>
      <select id="lead-field-source" className="form-select" value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">All events and walks</option>
        {options.map((o) => (
          <option key={o.slug} value={o.slug}>{o.name}{o.starts_on ? ` (${formatSourceDate(o.starts_on)})` : ''}</option>
        ))}
        {value && !options.some((o) => o.slug === value) && <option value={value}>{value}</option>}
      </select>
    </div>
  );
}

export function FieldSourceBadge({ lead, options }: { lead: { source?: string; utm_campaign?: string; form_type?: string }; options: FieldSourceOption[] }): React.ReactElement | null {
  // No options means the lookups answered 404: ENABLE_SYNAPSE_CONNECT is off (the default printed-card source always
  // exists when it is on), so a card lead left over after a rollback shows no badge either.
  if (lead.source !== CONNECT_SOURCE || options.length === 0) return null;
  const slug = lead.utm_campaign || '';
  const name = options.find((o) => o.slug === slug)?.name || slug || 'Synapse Connect';
  const how = ARRIVAL_SHORT[lead.form_type || ''];
  return (
    <span className="badge bg-info text-dark ms-2" style={{ fontSize: '0.65rem', verticalAlign: 'middle' }} title={`Met through Ali's card: ${name}${how ? `, ${how}` : ''}`} data-field-source={slug}>
      <i className="ri-map-pin-user-line me-1" aria-hidden="true" />{name}
    </span>
  );
}

export function LeadFieldSourceSection({ leadId }: { leadId: number }): React.ReactElement | null {
  const [source, setSource] = useState<LeadFieldSource | null>(null);
  useEffect(() => {
    let live = true;
    setSource(null);
    api.get<{ field_source: LeadFieldSource | null }>(`/api/admin/leads/${leadId}/field-source`, { quiet: true })
      .then((res) => { if (live) setSource(res.data.field_source); })
      .catch(() => { /* lookup failed: the card stays hidden, the lead page still works */ });
    return () => { live = false; };
  }, [leadId]);
  if (!source) return null;
  return (
    <div className="mb-4" data-testid="lead-field-source">
      <SectionCard title="Where Ali met them">
        <div className="row g-3">
          <div className="col-md-6"><div className="text-muted small">Source</div><div className="fw-medium">{source.known ? source.name : `${source.name} (no longer on file)`}</div></div>
          <div className="col-md-3"><div className="text-muted small">Kind</div><div>{KIND_LABEL[source.kind] ?? source.kind}</div></div>
          <div className="col-md-3"><div className="text-muted small">Date</div><div>{formatSourceDate(source.starts_on) || 'Not set'}</div></div>
          <div className="col-12"><div className="text-muted small">How they arrived</div><div>{source.arrival}</div></div>
        </div>
      </SectionCard>
    </div>
  );
}
