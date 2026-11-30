import React, { useCallback, useEffect, useState } from 'react';
import api from '../../../utils/api';
import { SectionCard, StatusBadge } from '../../../components/admin/shell';
import { errorOf } from './clientTypes';

/**
 * EP3.2 staff side of AI training seats (M0 Q6): set the client's seat count, and approve or decline colleagues the
 * client invited past it. Approving sends the sign-in invite once, even if pressed twice; approving past the seat count
 * also raises the count to cover that person.
 */
interface Invite { id: string; email: string; status: string; requestedAt: string; sentAt: string | null }
interface Training { seats: number; seatsUsed: number; invites: Invite[] }
const TONE: Record<string, 'info' | 'success' | 'neutral'> = { pending: 'info', sent: 'success', declined: 'neutral' };
const WORD: Record<string, string> = { pending: 'Waiting for approval', sent: 'Invite sent', declined: 'Declined' };

export default function StaffTrainingPanel({ clientId }: { clientId: string }): React.ReactElement {
  const base = `/api/admin/enterprise-clients/${clientId}/portal/training`;
  const [t, setT] = useState<Training | null>(null);
  const [seats, setSeats] = useState('');
  const [error, setError] = useState('');
  const load = useCallback(async () => {
    try {
      const d = (await api.get(base)).data as Partial<Training> | undefined;
      // An unexpected reply must not take the whole client page down: show it as this panel's error.
      if (typeof d?.seats !== 'number' || !Array.isArray(d?.invites)) { setError('Training could not be loaded.'); return; }
      setError(''); setT(d as Training); setSeats(String(d.seats));
    } catch (e) { setError(errorOf(e)); }
  }, [base]);
  useEffect(() => { load(); }, [load]);
  const run = (fn: () => Promise<unknown>) => { setError(''); fn().then(load).catch((e) => setError(errorOf(e))); };
  const n = Number(seats);
  const validSeats = /^\d+$/.test(seats) && n <= 10_000;
  return (
    <SectionCard title="AI training seats" icon="team-line">
      {error ? <div className="alert alert-danger py-1 px-2 small" role="alert">{error}</div> : null}
      {t ? (
        <>
          <div className="d-flex flex-wrap gap-2 align-items-center mb-2">
            <span className="small">In use: <b>{t.seatsUsed}</b> of</span>
            <input className="form-control form-control-sm" style={{ width: 90 }} aria-label="Seats" inputMode="numeric" value={seats} onChange={(e) => setSeats(e.target.value)} />
            <button type="button" className="btn btn-primary btn-sm" disabled={!validSeats || n === t.seats} onClick={() => run(() => api.put(`${base}/seats`, { seats: n }))}>Save seats</button>
          </div>
          {t.invites.length === 0 ? <p className="small text-muted mb-0">No training invites from this client yet.</p> : (
            <ul className="list-unstyled mb-0">{t.invites.map((i) => (
              <li key={i.id} className="d-flex flex-wrap gap-2 align-items-center mb-1" data-testid="staff-training-invite">
                <span className="fw-semibold">{i.email}</span><StatusBadge label={WORD[i.status] || i.status} tone={TONE[i.status] || 'neutral'} />
                {i.status === 'pending' ? (
                  <>
                    {/* Approving past the count raises it to cover this person, so the client never sees "3 / 2". */}
                    <button type="button" className="btn btn-outline-primary btn-sm" onClick={() => run(() => api.post(`${base}/invites/${i.id}/approve`, {}))}>
                      {t.seatsUsed >= t.seats ? 'Approve, send and add a seat' : 'Approve and send'}
                    </button>
                    <button type="button" className="btn btn-link btn-sm p-0" onClick={() => run(() => api.post(`${base}/invites/${i.id}/decline`, {}))}>Decline</button>
                  </>
                ) : null}
              </li>
            ))}</ul>
          )}
        </>
      ) : null}
    </SectionCard>
  );
}
