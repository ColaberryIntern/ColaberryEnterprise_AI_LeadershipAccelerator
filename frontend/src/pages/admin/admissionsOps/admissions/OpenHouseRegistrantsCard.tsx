import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { SectionCard } from '../../../../components/admin/shell';
import { personPath } from '../../../../adminOs/personLink';
import { getOpenHouseRegistrants, type OpenHouseRegistrant, type OpenHouseRegistrantList } from '../../../../services/admissionsOpsAdmissionsApi';
import { centralTime } from '../today/todayFormat';

/**
 * Who is registered for the current Open House, with name, email and phone, so Admissions can contact them
 * (board request a7cc9323). Both rosters: our own sign-up form and Eventbrite. Its own load, so a failure here never
 * blanks the rest of the Admissions screen. A roster or phone lookup that could not be read is said plainly, never
 * shown as an empty list or a blank phone that looks like "we have none".
 */
export const VIA: Record<OpenHouseRegistrant['registered_via'], string> = { our_form: 'Our form', eventbrite: 'Eventbrite', both: 'Both' };

/** The name opens the person's 360 (Ali, 2026-12-21), through the one helper every admin name uses. A registrant
 *  with no name still links, so the record is one click away; a row with no usable email stays plain text. */
export function NameCell({ r }: { r: OpenHouseRegistrant }): React.ReactElement {
  const to = personPath({ email: r.email });
  const label = r.name ?? <span className="ops-muted">Not given</span>;
  if (!to) return <>{label}</>;
  return <Link to={to} data-testid="oh-registrant-360" aria-label={`Open the 360 record for ${r.name ?? r.email}`}>{label}</Link>;
}

type State = { kind: 'loading' } | { kind: 'denied' } | { kind: 'failed' } | { kind: 'ready'; data: OpenHouseRegistrantList };

export function RegistrantsView({ data }: { data: OpenHouseRegistrantList }): React.ReactElement {
  if (!data.event) return <p className="ops-muted small mb-0" data-testid="oh-registrants-no-event">No Open House is announced yet, so there is no one to list.</p>;
  return (
    <>
      <p className="small mb-2" data-testid="oh-registrants-event">
        <strong>{data.event.name}</strong>{data.event.starts_at ? `, ${centralTime(data.event.starts_at)}` : ''}: {data.registrants.length.toLocaleString('en-US')} registered.
      </p>
      {data.eventbrite_status === 'unavailable' ? <div className="alert alert-warning py-2 small" role="status" data-testid="oh-registrants-eb-unavailable">Eventbrite could not be read just now, so only people who used our own form are listed. Reload to try again.</div> : null}
      {data.phones_status === 'unavailable' ? <div className="alert alert-warning py-2 small" role="status" data-testid="oh-registrants-phones-unavailable">Phone numbers could not be looked up just now. Reload to try again.</div> : null}
      {!data.registrants.length ? <p className="ops-muted small mb-0" data-testid="oh-registrants-none">No one has registered yet.</p> : (
        <div className="table-responsive">
          <table className="table table-sm mb-1" data-testid="oh-registrants">
            <thead><tr><th scope="col">Name</th><th scope="col">Email</th><th scope="col">Phone</th><th scope="col">Registered via</th><th scope="col">Registered</th></tr></thead>
            <tbody>
              {data.registrants.map((r) => (
                <tr key={r.email} data-testid="oh-registrant">
                  <td><NameCell r={r} /></td>
                  <td><a href={`mailto:${r.email}`}>{r.email}</a></td>
                  <td>{r.phone ? <a href={`tel:${r.phone.replace(/[^\d+]/g, '')}`}>{r.phone}</a> : <span className="ops-muted">Not on file</span>}</td>
                  <td>{VIA[r.registered_via]}</td>
                  <td>{r.registered_at ? centralTime(r.registered_at) : <span className="ops-muted">On Eventbrite</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="ops-source-line small mb-0">Phones come from the matching lead record; neither sign-up form asks for one. Pulled {centralTime(data.generated_at)}.</p>
    </>
  );
}

export default function OpenHouseRegistrantsCard(): React.ReactElement {
  const [state, setState] = useState<State>({ kind: 'loading' });
  const load = useCallback(() => {
    setState({ kind: 'loading' });
    getOpenHouseRegistrants()
      .then((data) => setState({ kind: 'ready', data }))
      .catch((err: { response?: { status?: number } }) => setState({ kind: err?.response?.status === 403 ? 'denied' : 'failed' }));
  }, []);
  useEffect(() => { load(); }, [load]);
  return (
    <div id="open-house-registrants" className="mt-3">
      <SectionCard title="Open House registrants" subtitle="Everyone registered for the next Open House, with contact details. Staff only." icon="contacts-book-line">
        {state.kind === 'loading' ? <p className="ops-muted small mb-0" role="status">Loading registrants.</p> : null}
        {state.kind === 'denied' ? <p className="ops-muted small mb-0" data-testid="oh-registrants-denied">Your login does not include contact details for Open House registrants. Ask an admin for access.</p> : null}
        {state.kind === 'failed' ? <div className="alert alert-warning py-2 small mb-0" role="alert" data-testid="oh-registrants-error">The registrant list did not load. <button type="button" className="btn btn-sm btn-outline-secondary ms-2" onClick={load}>Try again</button></div> : null}
        {state.kind === 'ready' ? <RegistrantsView data={state.data} /> : null}
      </SectionCard>
    </div>
  );
}
