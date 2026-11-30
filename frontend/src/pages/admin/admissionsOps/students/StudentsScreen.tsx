import React, { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { SectionCard } from '../../../../components/admin/shell';
import {
  deleteView, getReviewQueue, getStudents, listViews, saveView, searchStudents,
  type ReviewItem, type SavedView, type SearchBy, type SearchResult, type StudentsPayload, type ViewFilters,
} from '../../../../services/admissionsOpsStudentsApi';
import { useAgentSurface } from '../agent/agentSurface';
import { isSearchBy } from '../OpsSearchBox';
import SearchResults from './SearchResults';
import StudentsTable from './StudentsTable';
import { DuplicatesPanel, SavedViewsPanel } from './StudentsSide';
import { FILTER_LABEL, applyFilters, compact, options, type FilterKey } from './studentsFilter';

/**
 * Students (AO4.1, kit SPEC 4.3, demo/Students.html): one row per person with academic, contract, financial and
 * placement in separate columns, each naming its source; filters; the possible-duplicates queue; the person's saved
 * views. The header search box sends ?q= here, and the results are read live from every connected system. While the
 * list is the sample, a label says so.
 */
function useSearch(q: string | null, by: SearchBy): { result: SearchResult | null; failed: boolean } {
  const [state, setState] = useState<{ result: SearchResult | null; failed: boolean }>({ result: null, failed: false });
  useEffect(() => {
    if (!q) return undefined;
    let live = true;
    setState({ result: null, failed: false });
    searchStudents(q, by).then((r) => { if (live) setState({ result: r, failed: false }); }).catch(() => { if (live) setState({ result: null, failed: true }); });
    return () => { live = false; };
  }, [q, by]);
  return state;
}

export default function StudentsScreen(): React.ReactElement {
  const [params] = useSearchParams();
  const q = params.get('q')?.trim() || null;
  const byParam = params.get('by');
  const search = useSearch(q, isSearchBy(byParam) ? byParam : 'auto');
  const [data, setData] = useState<StudentsPayload | null>(null);
  const [failed, setFailed] = useState(false);
  const [filters, setFilters] = useState<ViewFilters>({});
  const [views, setViews] = useState<SavedView[] | null>(null);
  const [viewError, setViewError] = useState<string | null>(null);
  const [queue, setQueue] = useState<{ items: ReviewItem[] | null; failed: boolean }>({ items: null, failed: false });
  const load = useCallback(() => { setFailed(false); getStudents().then(setData).catch(() => setFailed(true)); }, []);
  useEffect(() => {
    load();
    listViews().then(setViews).catch(() => { setViews([]); setViewError('Saved views did not load.'); });
    getReviewQueue().then((items) => setQueue({ items, failed: false })).catch(() => setQueue({ items: null, failed: true }));
  }, [load]);
  useAgentSurface('students', () => ({ sources: [] }));

  const onSave = (name: string) => {
    setViewError(null);
    saveView(name, compact(filters))
      .then((v) => setViews((vs) => [...(vs ?? []).filter((x) => x.name !== v.name), v].sort((a, b) => a.name.localeCompare(b.name))))
      .catch(() => setViewError(`"${name}" was not saved.`));
  };
  const onDelete = (v: SavedView) => {
    setViewError(null);
    deleteView(v.id).then(() => setViews((vs) => (vs ?? []).filter((x) => x.id !== v.id))).catch(() => setViewError(`"${v.name}" was not deleted.`));
  };
  const set = (k: keyof ViewFilters, v: string | boolean) => setFilters((f) => compact({ ...f, [k]: v === '' ? undefined : v }));

  if (failed) {
    return (
      <div className="alert alert-warning d-flex align-items-center justify-content-between" role="alert" data-testid="students-error">
        <span>Students did not load.</span>
        <button type="button" className="btn btn-sm btn-outline-secondary" onClick={load}>Try again</button>
      </div>
    );
  }
  const rows = data ? applyFilters(data.rows, filters) : [];
  return (
    <div className="ops-students" data-testid="ops-students">
      {q && <SearchResults result={search.result} failed={search.failed} />}
      {data?.sample && <p className="ops-sample" role="note" data-testid="students-sample">Sample list. Every name and status below is invented. Search above reads the connected systems live.</p>}
      <div className="ops-students-grid">
        <SectionCard title="Students" subtitle="One row per person. Academic, contract, financial and placement status stay in separate columns on purpose." icon="team-line">
          <div className="ops-filters d-flex flex-wrap gap-2 mb-3" data-testid="students-filters">
            {(Object.keys(FILTER_LABEL) as FilterKey[]).map((k) => (
              <label key={k} className="ops-filter small">
                {FILTER_LABEL[k]}
                <select className="form-select form-select-sm" value={(filters[k] as string) ?? ''} onChange={(e) => set(k, e.target.value)} data-testid={`filter-${k}`}>
                  <option value="">All</option>
                  {options(data?.rows ?? [], k).map((o) => <option key={o} value={o}>{o}</option>)}
                </select>
              </label>
            ))}
            <label className="ops-filter small d-flex align-items-end gap-1">
              <input type="checkbox" checked={!!filters.attention_only} onChange={(e) => set('attention_only', e.target.checked)} data-testid="filter-attention" />
              Needs attention only
            </label>
          </div>
          {data ? <><p className="ops-muted small" data-testid="students-count">{rows.length} of {data.rows.length} students, the ones with something open first</p><StudentsTable rows={rows} /></>
            : <p className="ops-muted" role="status">Loading students.</p>}
        </SectionCard>
        <div>
          <DuplicatesPanel items={queue.items} failed={queue.failed} />
          <SavedViewsPanel views={views} error={viewError} canSave={Object.keys(filters).length > 0} onApply={(v) => setFilters(v.filters)} onSave={onSave} onDelete={onDelete} />
        </div>
      </div>
    </div>
  );
}
