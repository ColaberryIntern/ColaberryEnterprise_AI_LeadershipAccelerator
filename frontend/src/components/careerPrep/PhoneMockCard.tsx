import React, { useCallback, useEffect, useState } from 'react';
import portalApi from '../../utils/portalApi';

/**
 * Phone mock interview (beta): the student asks our AI interviewer to call them. Renders nothing unless
 * the server says the feature is on for this student. The number is sent once with the request and is
 * never shown back (the server never returns it).
 */
interface CoachNote { question: string; note: string }
interface PhoneMock {
  id: string; status: 'requested' | 'dialing' | 'in_call' | 'completed' | 'failed' | 'refused'; createdAt: string;
  questions: string[]; transcript: string | null; coaching: { notes?: CoachNote[]; unavailable?: boolean } | null;
}
interface Props { interviewId?: string }

const STATUS: Record<PhoneMock['status'], string> = {
  requested: 'Getting ready to call', dialing: 'Calling you now', in_call: 'In the call', completed: 'Done', failed: 'Did not connect', refused: 'Not available right now',
};
const REASON: Record<string, string> = {
  MockInProgress: 'A call is already on its way. Please pick up when your phone rings.',
  DailyLimit: 'You have used today\'s two practice calls. Try again tomorrow.',
  NotNow: 'We cannot place the call right now. Please try again in a few minutes.',
  NoPhoneOnFile: 'There is no phone number on your Colaberry profile yet. Add it in your profile settings, then try again.',
  NotYourNumber: 'That is not the number on your Colaberry profile. We can only call the number on your profile.',
  ValidationError: 'Please enter a US phone number, like 214 555 0100.',
};
/**
 * A NotNow refusal carries the voice gateway's reason. The per-number cap (2 calls to one number in any 24 hours,
 * across every Colaberry calling path) is not "a few minutes": say so, and say when. "Tomorrow" is always safe: every
 * counted call is at most 24 hours old. Unknown reasons keep the generic NotNow text.
 */
const REFUSAL: Record<string, string> = {
  destination_cap: 'This phone number has already had two calls from us in the last 24 hours, so we cannot call it again yet. Please try again tomorrow.',
  route_cap: 'Practice calls have reached today\'s limit. Please try again tomorrow.',
  tenant_cap: 'Practice calls have reached today\'s limit. Please try again tomorrow.',
};
const FALLBACK = 'We could not start the call. Please try again in a few minutes.';

/** Pure: the message for a failed request, from the server's error code and (for NotNow) the gateway's reason. */
export function requestErrorMessage(error: string, reason?: string): string {
  if (error === 'NotNow' && reason && REFUSAL[reason]) return REFUSAL[reason];
  return REASON[error] ?? FALLBACK;
}

export function PhoneMockCard({ interviewId }: Props) {
  const [available, setAvailable] = useState(false);
  const [mocks, setMocks] = useState<PhoneMock[]>([]);
  const [phone, setPhone] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const r = await portalApi.get('/api/portal/career-prep/phone-mocks');
      setAvailable(Boolean(r.data?.available));
      setMocks(Array.isArray(r.data?.mocks) ? r.data.mocks : []);
    } catch {
      setAvailable(false); // the feature is optional: a failed check simply hides the card
    }
  }, []);

  useEffect(() => { void load(); }, [load]);
  // While a call is in progress, refresh every 15 seconds so the status and feedback appear on their own.
  const active = mocks.some((m) => m.status === 'requested' || m.status === 'dialing' || m.status === 'in_call' || (m.status === 'completed' && !m.coaching));
  useEffect(() => {
    if (!active) return undefined;
    const t = window.setInterval(() => { void load(); }, 15000);
    return () => window.clearInterval(t);
  }, [active, load]);

  if (!available) return null;

  const request = async () => {
    setBusy(true); setMessage(null);
    try {
      await portalApi.post('/api/portal/career-prep/phone-mocks', { phone, confirm: true, ...(interviewId ? { interviewId } : {}) });
      setMessage('Calling you in about a minute. The interviewer is an AI; no audio is recorded.');
      setPhone(''); setConfirmed(false);
      await load();
    } catch (e) {
      const data = (e as { response?: { data?: { error?: string; reason?: string } } }).response?.data;
      setMessage(requestErrorMessage(data?.error ?? '', data?.reason));
    } finally { setBusy(false); }
  };

  return (
    <div className="card border-0 shadow-sm mt-4">
      <div className="card-header bg-white fw-semibold">Phone mock interview <span className="badge bg-secondary ms-2">Beta</span></div>
      <div className="card-body">
        <p className="small text-muted mb-3">Our AI interviewer calls the phone number on your Colaberry profile and asks 3 to 5 questions from your interview, one at a time. Afterwards you get the transcript and a short coaching note for each answer. No audio is recorded; the transcript is kept for 30 days. You can ask for a call any time of day, two a day.</p>
        <div className="d-flex flex-wrap gap-2 align-items-end mb-2">
          <div>
            <label htmlFor="cp-mock-phone" className="form-label small mb-1">The phone number on your profile</label>
            <input id="cp-mock-phone" type="tel" inputMode="tel" autoComplete="tel" className="form-control form-control-sm" style={{ maxWidth: 220 }}
              value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="214 555 0100" />
          </div>
          <button type="button" className="btn btn-primary btn-sm" disabled={busy || !confirmed || phone.replace(/\D/g, '').length < 10} onClick={() => { void request(); }}>
            {busy ? 'Starting...' : 'Call me now'}
          </button>
        </div>
        <div className="form-check mb-2">
          <input id="cp-mock-confirm" className="form-check-input" type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />
          <label htmlFor="cp-mock-confirm" className="form-check-label small">This is my number, and I agree to a practice call from Colaberry's AI interviewer now.</label>
        </div>
        {message && <p role="status" className="small mb-2">{message}</p>}
        {mocks.length > 0 && (
          <ul className="list-group list-group-flush mt-3">
            {mocks.map((m) => (
              <li key={m.id} className="list-group-item px-0">
                <div className="d-flex justify-content-between align-items-center">
                  <span className="small">{new Date(m.createdAt).toLocaleString()} <span className="text-muted">- {STATUS[m.status]}</span></span>
                  {m.status === 'completed' && (
                    <button type="button" className="btn btn-link btn-sm" aria-expanded={open === m.id} onClick={() => setOpen(open === m.id ? null : m.id)}>
                      {open === m.id ? 'Hide' : 'See feedback'}
                    </button>
                  )}
                </div>
                {open === m.id && (
                  <div className="mt-2">
                    {m.coaching?.notes?.map((n) => (
                      <div key={n.question} className="mb-2"><div className="small fw-semibold">{n.question}</div><div className="small">{n.note}</div></div>
                    ))}
                    {!m.coaching && <p className="small text-muted">Your coaching notes are being written. This takes about a minute.</p>}
                    {m.coaching?.unavailable && <p className="small text-muted">Coaching notes are not available for this call. Your transcript is below.</p>}
                    {m.transcript && <details className="small"><summary>Transcript</summary><pre className="small mb-0" style={{ whiteSpace: 'pre-wrap' }}>{m.transcript}</pre></details>}
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

export default PhoneMockCard;
