import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import type { SearchBy } from '../../../services/admissionsOpsStudentsApi';
import { screenHref } from './screens';

/** What the search box can look up. "Any" lets the server read the key from the text's shape; a GHL contact id has no
 *  shape of its own, so it must be chosen here. */
export const SEARCH_BY: Array<{ by: SearchBy; label: string }> = [
  { by: 'auto', label: 'Any' },
  { by: 'name', label: 'Name' },
  { by: 'email', label: 'Email' },
  { by: 'phone', label: 'Phone' },
  { by: 'student_id', label: 'Student ID' },
  { by: 'ghl_contact', label: 'GHL contact ID' },
  { by: 'tfc_contract', label: 'TFC contract' },
];
export const isSearchBy = (v: string | null): v is SearchBy => SEARCH_BY.some((o) => o.by === v);

/**
 * The header search box on every Admissions & Ops screen (AO4.1). Search by name, email, phone, student ID, GHL contact
 * ID or TFC contract number; it opens Students with ?q= (and ?by= when a key is chosen), where the results are read
 * live. Nothing is sent until the person submits; the text travels only as a URL parameter, validated by the server.
 */
export default function OpsSearchBox(): React.ReactElement {
  const [q, setQ] = useState('');
  const [by, setBy] = useState<SearchBy>('auto');
  const navigate = useNavigate();
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const t = q.trim();
    if (!t) return;
    const params = new URLSearchParams({ q: t.slice(0, 200) });
    if (by !== 'auto') params.set('by', by);
    navigate(`${screenHref('students')}?${params.toString()}`);
  };
  return (
    <form role="search" className="ops-search d-flex flex-wrap gap-2" aria-label="Find a student" onSubmit={submit}>
      <label className="visually-hidden" htmlFor="ops-search-by">Search by</label>
      <select id="ops-search-by" className="form-select form-select-sm ops-search-by" value={by} onChange={(e) => setBy(e.target.value as SearchBy)} data-testid="ops-search-by">
        {SEARCH_BY.map((o) => <option key={o.by} value={o.by}>{o.label}</option>)}
      </select>
      <label className="visually-hidden" htmlFor="ops-search-input">Find a student</label>
      <input id="ops-search-input" type="search" className="form-control form-control-sm" maxLength={200} placeholder="Find a student"
        value={q} onChange={(e) => setQ(e.target.value)} data-testid="ops-search-input" />
      <button type="submit" className="btn btn-sm btn-outline-secondary text-nowrap" data-testid="ops-search-submit">Search</button>
    </form>
  );
}
