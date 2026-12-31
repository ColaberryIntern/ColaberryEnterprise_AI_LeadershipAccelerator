import React, { useState } from 'react';
import { errorClassOf, errorText, requestCall, requestCallCode } from '../../services/solutionPackApi';

/**
 * "Call me now" (SP1.10): after the demo starts, the visitor can hear the same front desk on their own phone.
 * Step 1: a US mobile number and consent, then a texted code. Step 2: the 6-digit code, then the call. Step 3: we are
 * calling. Every limit and check is on the server; this panel only shows its answers (the server's own sentences).
 */
export const CONSENT_TEXT = 'Call me at this number for this demo. Standard message and data rates apply for the code.';
type Step = 'phone' | 'code' | 'calling';
/** Refusals that mean the code step is over: back to the number. */
const BACK_TO_PHONE = new Set(['NotVerified', 'TooManyAttempts', 'AlreadyCalled']);

export interface CallMePanelProps { slug: string; sessionId: string; agency: string }

export default function CallMePanel({ slug, sessionId, agency }: CallMePanelProps) {
  const [step, setStep] = useState<Step>('phone');
  const [phone, setPhone] = useState('');
  const [consent, setConsent] = useState(false);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const sendCode = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!phone.trim()) { setError('Enter your mobile number.'); return; }
    if (!consent) { setError('Tick the box to say we may call this number for the demo.'); return; }
    setBusy(true);
    setError(null);
    try {
      await requestCallCode(slug, sessionId, phone.trim());
      setCode('');
      setStep('code');
    } catch (err) {
      setError(errorText(err, 'We could not text a code. Try again in a minute.'));
    } finally { setBusy(false); }
  };

  const callMe = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!/^\d{6}$/.test(code.trim())) { setError('Enter the 6-digit code from the text.'); return; }
    setBusy(true);
    setError(null);
    try {
      await requestCall(slug, sessionId, code.trim());
      setStep('calling');
    } catch (err) {
      setError(errorText(err, 'The call did not go through. Try again in a minute.'));
      if (BACK_TO_PHONE.has(errorClassOf(err))) setStep('phone');
      if (errorClassOf(err) === 'CallInProgress') setStep('calling');
    } finally { setBusy(false); }
  };

  return (
    <section className="sp-call" aria-label="Call me now">
      <h3>Hear it on your phone</h3>
      <p className="sp-note">
        Our demo line calls you and answers as {agency || 'your business'}. Play one of your customers calling in. Calls last up to 3 minutes.
      </p>
      {step === 'phone' && (
        <form className="sp-call-form" onSubmit={sendCode} noValidate>
          <div className="sp-field"><label className="sp-label" htmlFor="sp-call-phone">Your mobile number (US)</label>
            <input id="sp-call-phone" className="form-control" type="tel" inputMode="tel" autoComplete="tel" maxLength={20}
              value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="214 555 0123" /></div>
          <label className="sp-consent"><input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} /> {CONSENT_TEXT}</label>
          <button type="submit" className="btn btn-primary" disabled={busy}>{busy ? 'Sending...' : 'Text me a code'}</button>
        </form>
      )}
      {step === 'code' && (
        <form className="sp-call-form" onSubmit={callMe} noValidate>
          <div className="sp-field"><label className="sp-label" htmlFor="sp-call-code">6-digit code from the text</label>
            <input id="sp-call-code" className="form-control sp-code" inputMode="numeric" autoComplete="one-time-code" maxLength={6}
              value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} /></div>
          <div className="sp-call-actions">
            <button type="submit" className="btn btn-primary" disabled={busy}>{busy ? 'Calling...' : 'Call me'}</button>
            <button type="button" className="btn btn-link" onClick={() => { setStep('phone'); setError(null); }} disabled={busy}>Use a different number</button>
          </div>
        </form>
      )}
      {step === 'calling' && (
        <p className="sp-done" role="status">Calling you now. Answer the call from our demo line; your phone will show our number.</p>
      )}
      {error && <p className="sp-problem" role="alert">{error}</p>}
    </section>
  );
}
