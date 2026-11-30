import React, { useCallback, useEffect, useState } from 'react';
import { SectionCard } from '../shell';
import { hangUpCall, listLiveCalls, statusOf, studioErrorMessage, type LiveCall } from '../../../services/voiceStudioApi';
import { ENGINE_LABEL } from './voiceStudioFormat';

/**
 * AB2.3: calls in progress on our engines, with a hang-up for each. Hanging up takes a second click and
 * goes through the carrier; the server allows it for full admins only and records who did it. A Synthflow
 * call is never listed (it is not ours to end). No phone number appears.
 */
/** States in which the carrier has the call, so a hang-up can reach it (earlier states are not dialed yet). */
const DIALED = new Set(['ringing', 'answered', 'session_active', 'dispatch_unknown']);
const REASON: Record<string, string> = { already_ended: 'it has already ended', not_dialed_yet: 'it has not been dialed yet', not_our_engine: 'it is not on one of our engines' };

export default function LiveCallsPanel(): React.ReactElement {
  const [calls, setCalls] = useState<LiveCall[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ tone: 'success' | 'danger'; text: string } | null>(null);

  const load = useCallback(() => { listLiveCalls().then((c) => { setCalls(c); setError(null); }).catch((e) => setError(studioErrorMessage(e, 'Live calls could not be loaded.'))); }, []);
  useEffect(() => { load(); }, [load]);

  const end = async (id: string) => {
    setConfirm(null); setMsg(null);
    try { await hangUpCall(id); setMsg({ tone: 'success', text: 'The call was ended.' }); load(); } catch (e) {
      const reason = (e as { response?: { data?: { reason?: string } } })?.response?.data?.reason;
      setMsg({ tone: 'danger', text: `Not ended: ${reason ? REASON[reason] ?? reason : statusOf(e) === 403 ? 'this needs a full administrator' : studioErrorMessage(e, 'the carrier did not confirm')}.` });
    }
  };

  return (
    <SectionCard title="Live calls" icon="phone-line" actions={<button type="button" className="btn btn-sm btn-outline-secondary" onClick={load}>Refresh</button>}>
      <div role="status" aria-live="polite">{msg && <div className={`alert alert-${msg.tone} small`} data-testid="live-msg">{msg.text}</div>}</div>
      {error ? <div className="alert alert-danger small mb-0" role="alert">{error}</div>
        : calls === null ? <p className="small text-muted mb-0">Loading...</p>
        : calls.length === 0 ? <p className="small text-muted mb-0" data-testid="live-none">No calls in progress on our engines.</p> : (
          <ul className="list-unstyled mb-0 d-grid gap-2" data-testid="live-calls">
            {calls.map((c) => (
              <li key={c.id} className="d-flex flex-wrap justify-content-between align-items-center gap-2">
                <span className="small">{ENGINE_LABEL[c.engine] ?? c.engine}, {c.direction}, {c.state.replace(/_/g, ' ')}{c.test_mode ? ', test' : ''} <span className="text-muted">({c.purpose})</span></span>
                {confirm === c.id ? (
                  <span className="d-flex gap-1">
                    <button type="button" className="btn btn-sm btn-danger" onClick={() => { void end(c.id); }}>End this call now</button>
                    <button type="button" className="btn btn-sm btn-link" onClick={() => setConfirm(null)}>Cancel</button>
                  </span>
                ) : DIALED.has(c.state) ? <button type="button" className="btn btn-sm btn-outline-danger" onClick={() => setConfirm(c.id)}>Hang up</button> : <span className="small text-muted">not dialed yet</span>}
              </li>
            ))}
          </ul>
        )}
    </SectionCard>
  );
}
