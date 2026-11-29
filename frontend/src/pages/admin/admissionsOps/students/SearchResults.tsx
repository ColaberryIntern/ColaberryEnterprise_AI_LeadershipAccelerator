import React from 'react';
import { Link } from 'react-router-dom';
import { SectionCard } from '../../../../components/admin/shell';
import type { SearchResult } from '../../../../services/admissionsOpsStudentsApi';
import { OPS_BASE } from '../screens';
import { SOURCE_NAME } from './StudentsTable';

const BY_LABEL: Record<SearchResult['by'], string> = {
  name: 'name', email: 'email', phone: 'phone', student_id: 'student ID', ghl_contact: 'GHL contact ID', tfc_contract: 'TFC contract number',
};
const names = (ids: string[]) => ids.map((s) => SOURCE_NAME[s] ?? s).join(', ');

/**
 * Universal search results (AO4.1): live reads only. Says which systems were not asked because they are not connected,
 * and which failed, so "no results" is never mistaken for "nobody". A record links to Student 360 only when it belongs
 * to an Enterprise student (the platform record, or a confirmed identity link).
 */
export default function SearchResults({ result, failed }: { result: SearchResult | null; failed: boolean }): React.ReactElement {
  if (failed) return <div className="alert alert-warning" role="alert" data-testid="search-error">Search did not finish. Nothing is shown rather than a partial list.</div>;
  if (!result) return <p className="ops-muted" role="status" data-testid="search-loading">Searching.</p>;
  return (
    <SectionCard title={`Search: "${result.query}"`} subtitle={`By ${BY_LABEL[result.by]}, read live from each connected system`} icon="search-line">
      <div data-testid="search-results">
        {result.hits.length === 0
          ? <p className="mb-2" data-testid="search-none">No connected system has a match.</p>
          : (
            <ul className="list-unstyled mb-2">
              {result.hits.map((h) => (
                <li key={`${h.system}:${h.system_id}`} data-testid={`search-hit-${h.system}`} className="mb-1">
                  {h.enterprise_ref
                    ? <Link to={`${OPS_BASE}/students/${encodeURIComponent(h.enterprise_ref)}`}>{h.display_name}</Link>
                    : <span>{h.display_name}</span>}
                  <span className="ops-muted small"> in {SOURCE_NAME[h.system] ?? h.system}{h.email ? `, ${h.email}` : ''}{h.enterprise_ref ? '' : ', not linked to a student yet'}</span>
                </li>
              ))}
            </ul>
          )}
        {result.not_connected.length > 0 && <p className="ops-muted small mb-1" data-testid="search-not-connected">Not connected, so not searched: {names(result.not_connected)}.</p>}
        {result.skipped.length > 0 && (
          <p className="ops-down small mb-0" role="note" data-testid="search-skipped">
            Did not answer: {result.skipped.map((s) => `${SOURCE_NAME[s.system] ?? s.system} (${s.error_class})`).join(', ')}. A match there would not show.
          </p>
        )}
      </div>
    </SectionCard>
  );
}
