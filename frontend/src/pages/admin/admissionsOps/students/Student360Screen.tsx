import React, { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { decideLink, getStudent360, resolveStudent, type ResolveResult, type Student360 } from '../../../../services/admissionsOpsStudent360Api';
import { usePersonProfile } from '../../../../components/admin/person/usePersonProfile';
import PersonKpiRow from '../../../../components/admin/person/PersonKpiRow';
import type { Profile } from '../../../../adminOs/personTypes';
import { useAgentSurface } from '../agent/agentSurface';
import { OPS_BASE } from '../screens';
import Student360Cards, { Student360Lead } from './Student360Cards';
import Student360History from './Student360History';
import InvoicePaymentPanel from './InvoicePaymentPanel';
import { SOURCE_NAME } from './StudentsTable';
import { ExceptionsPanel, IdentityPanel, KnownPanel, NotesPanel, OpenItemsPanel, type IdentityActions } from './Student360Side';

/**
 * Student 360 (AO4.2, kit SPEC 4.4, demo 11_Student360): one student read from every system. Built on the person
 * profile's own pieces (usePersonProfile, PersonKpiRow) so the two pages show the same person the same way, plus:
 * identity and how each match was made; four status cards, each with its own source and sync time; one history
 * filterable by source; what is verified and what is not known; open items, notes, approved exceptions.
 * /admin/people/:ref is unchanged.
 */
type Load = { data: Student360 | null; error: string | null };

function useStudent360(ref: string): Load & { reload: () => void; refresh: () => Promise<void> } {
  const [state, setState] = useState<Load>({ data: null, error: null });
  const fetchIt = useCallback(() => getStudent360(ref).then((data) => setState({ data, error: null })).catch((err) => {
    const status = (err as { response?: { status?: number } })?.response?.status;
    setState({ data: null, error: status === 404 ? 'No such student.' : status === 400 ? 'That is not a student reference.' : 'This student did not load.' });
  }), [ref]);
  const reload = useCallback(() => { setState({ data: null, error: null }); void fetchIt(); }, [fetchIt]);
  useEffect(() => { reload(); }, [reload]);
  // After a match or a decision: read again without blanking the page.
  return { ...state, reload, refresh: fetchIt };
}

const OUTCOME_WORDS: Record<string, string> = { link: 'linked', needs_review: 'possible match, waiting for you', none: 'no match' };
/** What "Find in other systems" did, one clause per connected system, in plain words. */
export function resolveMessage(r: ResolveResult): string {
  const parts = r.systems.filter((x) => x.detail !== 'not connected')
    .map((x) => `${SOURCE_NAME[x.system] ?? x.system}: ${x.outcome === 'skipped' ? `did not answer (${x.detail ?? 'unknown'})` : OUTCOME_WORDS[x.outcome] ?? x.outcome}`);
  return parts.length ? `${parts.join('. ')}.` : 'No connected system to look in.';
}

/** The two identity actions, as a person. Each reads the page again afterwards; a failure says so and changes nothing. */
function useIdentityActions(data: Student360 | null, refresh: () => Promise<void>): IdentityActions | undefined {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  if (!data || data.sample) return undefined;
  const run = (work: () => Promise<string>) => {
    setBusy(true); setMessage(null);
    work().then(async (m) => { await refresh(); setMessage(m); })
      .catch(() => setMessage('That did not finish. Nothing was changed.')).finally(() => setBusy(false));
  };
  return {
    busy, message,
    onResolve: () => run(async () => resolveMessage(await resolveStudent(data.identity.enterprise_ref))),
    onDecide: (id, decision) => run(async () => { await decideLink(id, decision); return decision === 'confirm' ? 'Linked.' : 'Rejected. It will not be linked.'; }),
  };
}

/** The one line under the name: the student record, then each linked system and how it was matched. Never "on name". */
export function matchedLine(data: Student360): string {
  const how: Record<string, string> = { email: 'email', phone: 'phone', system_id: 'stored id', manual: 'confirmed by a person' };
  const linked = data.identity.links.filter((l) => l.status === 'linked').map((l) => `${SOURCE_NAME[l.system] ?? l.system} (${how[l.match_method] ?? l.match_method})`);
  const head = data.sample ? 'Sample record' : `Student ID ${data.identity.enterprise_ref}`;
  return linked.length ? `${head}. Linked: ${linked.join(', ')}.` : `${head}. No other system is linked yet.`;
}

export default function Student360Screen(): React.ReactElement {
  const { ref = '' } = useParams<{ ref: string }>();
  const { data, error, reload, refresh } = useStudent360(ref);
  const identityActions = useIdentityActions(data, refresh);
  // The person profile for a real student only; a sample person has none (an empty ref makes no request).
  const person = usePersonProfile(data && !data.sample ? `enrollment:${data.identity.enterprise_ref}` : '', { leadPanels: false });
  useAgentSurface('student360', () => ({ sources: [] }));

  if (error) {
    return (
      <div className="alert alert-warning d-flex align-items-center justify-content-between" role="alert" data-testid="student360-error">
        <span>{error}</span>
        <span className="d-flex gap-2">
          <button type="button" className="btn btn-sm btn-outline-secondary" onClick={reload}>Try again</button>
          <Link className="btn btn-sm btn-outline-secondary" to={`${OPS_BASE}/students`}>Back to Students</Link>
        </span>
      </div>
    );
  }
  if (!data) return <p className="ops-muted" role="status">Loading this student from each system.</p>;
  return <Student360View data={data} profile={person.profile} profileError={person.error} identityActions={identityActions} onPaymentApplied={() => { void refresh(); }} />;
}

/** The page body for one loaded student. Pure: what it shows comes only from its props. */
export function Student360View({ data, profile, profileError, identityActions, onPaymentApplied }: { data: Student360; profile: Profile | null; profileError: string | null; identityActions?: IdentityActions; onPaymentApplied?: () => void }): React.ReactElement {
  return (
    <div className="ops-360" data-testid="student360">
      <div className="d-flex align-items-baseline justify-content-between gap-2 mb-2">
        <h2 className="h4 mb-0" data-testid="student360-name">{data.identity.name}</h2>
        <Link className="small" to={`${OPS_BASE}/students`}>All students</Link>
      </div>
      {data.identity.program && <p className="mb-1">{data.identity.program}</p>}
      <p className="ops-muted small mb-2" data-testid="student360-matched">{matchedLine(data)}</p>
      {data.sample && <p className="ops-sample" role="note" data-testid="student360-sample">Sample person. Every status and event below is invented.</p>}
      {profile && <div className="mb-3"><PersonKpiRow profile={profile} /></div>}
      <Student360Lead lead={data.lead} />
      <Student360Cards cards={data.cards} />
      <div className="ops-students-grid mt-3">
        <div className="d-grid gap-3">
          <Student360History events={data.history} />
          <KnownPanel data={data} />
        </div>
        <div className="d-grid gap-3">
          <IdentityPanel data={data} actions={identityActions} />
          {!data.sample && onPaymentApplied && <InvoicePaymentPanel studentRef={data.identity.enterprise_ref} onApplied={onPaymentApplied} />}
          <OpenItemsPanel data={data} />
          <NotesPanel data={data} profile={profile} profileError={profileError} />
          <ExceptionsPanel />
        </div>
      </div>
    </div>
  );
}
