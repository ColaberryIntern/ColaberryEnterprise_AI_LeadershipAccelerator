import React, { useState } from 'react';
import { SectionCard } from '../../../../components/admin/shell';
import type { ReviewItem, SavedView } from '../../../../services/admissionsOpsStudentsApi';
import { SOURCE_NAME } from './StudentsTable';

/** The possible-duplicates queue (AO3.3): records waiting for a person. A name alone never merges anyone. */
export function DuplicatesPanel({ items, failed }: { items: ReviewItem[] | null; failed: boolean }): React.ReactElement {
  return (
    <SectionCard title="Possible duplicates" icon="git-merge-line">
      <div data-testid="students-duplicates">
        {failed && <p className="ops-down mb-2" role="note">The review queue did not load.</p>}
        {!failed && items === null && <p className="ops-muted mb-2">Loading.</p>}
        {items && (items.length === 0
          ? <p className="mb-2">Nothing waiting for a decision.</p>
          : (
            <>
              <p className="mb-2"><strong data-testid="students-duplicates-count">{items.length}</strong> {items.length === 1 ? 'needs' : 'need'} your decision</p>
              <ul className="list-unstyled mb-2">
                {items.slice(0, 8).map((i) => (
                  <li key={i.id} className="mb-1">{SOURCE_NAME[i.system] ?? i.system} record <code>{i.system_id}</code><span className="ops-muted small d-block">{i.reason ?? 'Uncertain match'}</span></li>
                ))}
              </ul>
            </>
          ))}
        <p className="ops-muted small mb-0">Records are matched on email, phone or ID. A name alone never merges two people.</p>
      </div>
    </SectionCard>
  );
}

/** The person's own saved views: apply one, save the current filters under a name, or delete one. */
export function SavedViewsPanel({ views, error, onApply, onSave, onDelete, canSave }: {
  views: SavedView[] | null; error: string | null; onApply: (v: SavedView) => void; onSave: (name: string) => void; onDelete: (v: SavedView) => void; canSave: boolean;
}): React.ReactElement {
  const [name, setName] = useState('');
  return (
    <SectionCard title="Saved views" icon="bookmark-line">
      <div data-testid="students-views">
        {error && <p className="ops-down mb-2" role="alert" data-testid="views-error">{error}</p>}
        {views === null && <p className="ops-muted mb-2">Loading.</p>}
        {views && views.length === 0 && !error && <p className="ops-muted mb-2">No saved views yet.</p>}
        {views && views.length > 0 && (
          <ul className="list-unstyled mb-2">
            {views.map((v) => (
              <li key={v.id} className="d-flex align-items-center justify-content-between mb-1">
                <button type="button" className="btn btn-link p-0 text-start" onClick={() => onApply(v)} data-testid={`view-apply-${v.name}`}>{v.name}</button>
                <button type="button" className="btn btn-sm btn-link ops-muted" onClick={() => onDelete(v)} aria-label={`Delete view ${v.name}`}>Delete</button>
              </li>
            ))}
          </ul>
        )}
        <form className="d-flex gap-2" onSubmit={(e) => { e.preventDefault(); if (name.trim()) { onSave(name.trim()); setName(''); } }}>
          <label className="visually-hidden" htmlFor="ops-view-name">Name this view</label>
          <input id="ops-view-name" className="form-control form-control-sm" maxLength={80} placeholder="Name these filters" value={name} onChange={(e) => setName(e.target.value)} data-testid="view-name" />
          <button type="submit" className="btn btn-sm btn-outline-secondary" disabled={!canSave || !name.trim()} data-testid="view-save">Save</button>
        </form>
      </div>
    </SectionCard>
  );
}
