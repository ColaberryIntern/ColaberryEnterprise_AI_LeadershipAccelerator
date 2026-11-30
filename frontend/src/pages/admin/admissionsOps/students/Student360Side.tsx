import React from 'react';
import { Link } from 'react-router-dom';
import { SectionCard } from '../../../../components/admin/shell';
import type { Student360 } from '../../../../services/admissionsOpsStudent360Api';
import type { Profile } from '../../../../adminOs/personTypes';
import { personPath } from '../../../../adminOs/personLink';
import { SOURCE_NAME } from './StudentsTable';

/** Student 360's side column (AO4.2): identity and match, verified vs not known, open items, notes, exceptions. */
const METHOD: Record<string, string> = { email: 'email', phone: 'phone', system_id: 'the stored id', name: 'name only (never linked on a name)', manual: 'a person' };
const LINK_STATE: Record<string, string> = { linked: 'Linked', needs_review: 'Waiting for review', rejected: 'Rejected' };

/**
 * What a person can do here (AO4.4): look for this student in every connected system (links by stored id, email or
 * phone; anything uncertain is queued, never linked on a name), and confirm or reject a queued match. Both are the
 * existing identity endpoints; a sample person has neither.
 */
export interface IdentityActions {
  busy: boolean;
  message: string | null;
  onResolve: () => void;
  onDecide: (linkId: string, decision: 'confirm' | 'reject') => void;
}

export function IdentityPanel({ data, actions }: { data: Student360; actions?: IdentityActions }): React.ReactElement {
  const { identity } = data;
  const act = data.sample ? undefined : actions;
  return (
    <SectionCard title="Identity and match" icon="fingerprint-line">
      <p className="small mb-2" data-testid="identity-anchor">
        {data.sample ? 'Sample person.' : <>app.colaberry enrollment <code>{identity.enterprise_ref}</code> is the student record.</>}
        {identity.email && <span className="d-block ops-muted">{identity.email}</span>}
      </p>
      {identity.links.length === 0 ? <p className="ops-muted small mb-2">No records in other systems are linked yet.</p> : (
        <ul className="list-unstyled small mb-2" data-testid="identity-links">
          {identity.links.map((l) => (
            <li key={`${l.system}-${l.system_id}`} className="mb-2" data-testid={`identity-link-${l.system}`}>
              <strong>{SOURCE_NAME[l.system] ?? l.system}</strong> {l.system_id}: {LINK_STATE[l.status]}, matched on {METHOD[l.match_method] ?? l.match_method} ({l.confidence} confidence)
              {l.reason && <span className="d-block ops-muted">{l.reason}</span>}
              {act && l.status === 'needs_review' && l.id && (
                <span className="d-flex gap-2 mt-1">
                  <button type="button" className="btn btn-sm btn-outline-primary" disabled={act.busy}
                    onClick={() => act.onDecide(l.id as string, 'confirm')} data-testid={`identity-confirm-${l.id}`}>Same person</button>
                  <button type="button" className="btn btn-sm btn-outline-secondary" disabled={act.busy}
                    onClick={() => act.onDecide(l.id as string, 'reject')} data-testid={`identity-reject-${l.id}`}>Not this student</button>
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
      {act && (
        <>
          <button type="button" className="btn btn-sm btn-outline-primary" disabled={act.busy} onClick={act.onResolve} data-testid="identity-resolve">
            {act.busy ? 'Looking' : 'Find in other systems'}
          </button>
          <span className="d-block ops-muted small mt-1">Matches on a stored id, email or phone only. Anything uncertain waits here for you.</span>
          {act.message && <p className="small mt-2 mb-0" role="status" data-testid="identity-message">{act.message}</p>}
        </>
      )}
    </SectionCard>
  );
}

export function KnownPanel({ data }: { data: Student360 }): React.ReactElement {
  return (
    <SectionCard title="What is verified, what is not known" icon="shield-check-line">
      <h3 className="h6">Verified</h3>
      {data.verified.length === 0 ? <p className="ops-muted small" data-testid="verified-none">Nothing could be read from any system.</p> : (
        <ul className="small" data-testid="verified-list">{data.verified.map((v) => <li key={v.system} data-system={v.system}>{v.text}</li>)}</ul>
      )}
      <h3 className="h6">Not known</h3>
      {data.not_known.length === 0 ? <p className="ops-muted small mb-0">Every system answered.</p> : (
        <ul className="small mb-0" data-testid="not-known-list">
          {data.not_known.map((n) => <li key={n.system} data-system={n.system} data-state={n.state}>{n.text}</li>)}
        </ul>
      )}
    </SectionCard>
  );
}

export function OpenItemsPanel({ data }: { data: Student360 }): React.ReactElement {
  return (
    <SectionCard title="Open items" icon="error-warning-line">
      {data.open_items.length === 0 ? <p className="ops-muted small mb-0" data-testid="open-items-none">Nothing open.</p> : (
        <ul className="small mb-0" data-testid="open-items">{data.open_items.map((o, i) => <li key={`${o.kind}-${i}`}>{o.text}</li>)}</ul>
      )}
    </SectionCard>
  );
}

/** Internal notes come from the person profile (the same record /admin/people shows), read only here. */
export function NotesPanel({ data, profile, profileError }: { data: Student360; profile: Profile | null; profileError: string | null }): React.ReactElement {
  const full = data.sample ? null : personPath({ enrollmentId: data.identity.enterprise_ref }, 'notes');
  const notes = profile?.acquisition?.notes;
  return (
    <SectionCard title="Internal notes" icon="sticky-note-line">
      <div data-testid="notes-panel">
        {data.sample ? <p className="ops-muted small mb-0">Sample person: there are no notes.</p>
          : profileError ? <p className="ops-muted small mb-1">{profileError}</p>
            : notes ? <p className="small mb-1" style={{ whiteSpace: 'pre-wrap' }}>{notes}</p>
              : <p className="ops-muted small mb-1">{profile ? 'No notes yet.' : 'Loading notes.'}</p>}
        {full && <Link className="small" to={full}>Open the full person profile to add a note</Link>}
      </div>
    </SectionCard>
  );
}

export function ExceptionsPanel(): React.ReactElement {
  return (
    <SectionCard title="Approved exceptions" icon="checkbox-circle-line">
      <p className="ops-muted small mb-0" data-testid="exceptions-panel">No exceptions are recorded yet. The exception queue arrives with Alerts in Release 3; until then nothing here is approved.</p>
    </SectionCard>
  );
}
