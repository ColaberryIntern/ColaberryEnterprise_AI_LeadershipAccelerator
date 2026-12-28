import React, { useRef, useState } from 'react';
import { errorMessageOf, SIGNUP_LINK_MINUTES, submitSignup, type SignupRequest } from '../../services/aliCardApi';
import { useTap } from './cardTaps';

/**
 * SC8.4 "Create my account" (R5_DESIGN_NOTE.md D1; backend SC8.3 POST /api/ali/session/:id/signup). Shown after an
 * Exchange and after a saved blueprint, prefilled with what the visitor already typed, so one tap makes the account.
 * The server makes or finds one lead and one account and sends exactly one email: a sign-in link that works for
 * 15 minutes. Then this shows the check-your-email state. Nothing here signs anyone in; the link does.
 *
 * Double tap: a ref guard (set before the first await) stops a second submit before React re-renders the disabled
 * button, so a double tap sends once. A retry after a failure reuses the attempt's correlation id, like Exchange.
 * Failures show the server's own words ("Check your details and try again.", "We could not send the email. Try
 * again.", the rate-limit line) or a plain fallback. No phone field (see ExchangeSheet).
 */
export interface QuickSignupProps {
  sessionId: string | null;
  prefill?: { name?: string; email?: string; company?: string };
  /** SC9.4: "Build this with Ali" opens the form at once instead of showing the "Create my account" button first. */
  startOpen?: boolean;
}

type Phase = 'closed' | 'open' | 'sending' | 'sent';

const FAILED = 'That did not go through. Try again.';

const newId = (): string => {
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  return c?.randomUUID ? c.randomUUID() : `su-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
};

export default function QuickSignup({ sessionId, prefill = {}, startOpen = false }: QuickSignupProps): React.ReactElement {
  const tap = useTap();
  const [fields, setFields] = useState({ name: prefill.name ?? '', email: prefill.email ?? '', company: prefill.company ?? '' });
  const [phase, setPhase] = useState<Phase>(startOpen ? 'open' : 'closed');
  const [error, setError] = useState<string | null>(null);
  const [sentTo, setSentTo] = useState('');
  const inFlight = useRef(false);
  const attempt = useRef<string | null>(null);

  const set = (k: keyof typeof fields) => (e: React.ChangeEvent<HTMLInputElement>): void => {
    setFields((f) => ({ ...f, [k]: e.target.value }));
  };

  const onSubmit = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault();
    if (inFlight.current) return;
    if (!sessionId) { setError('This visit has ended. Reload the card and try again.'); return; }
    const body: SignupRequest = { name: fields.name.trim(), email: fields.email.trim() };
    if (!body.name || !body.email) { setError('Add your name and email.'); return; }
    if (fields.company.trim()) body.company = fields.company.trim();
    inFlight.current = true;
    attempt.current = attempt.current ?? newId();
    setPhase('sending');
    setError(null);
    try {
      await submitSignup(sessionId, body, attempt.current);
      attempt.current = null;
      tap('signup_sent');
      setSentTo(body.email);
      setPhase('sent');
    } catch (err) {
      setPhase('open');
      setError(errorMessageOf(err) ?? FAILED);
    } finally {
      inFlight.current = false;
    }
  };

  if (phase === 'sent') {
    return (
      <div className="ac-signup" aria-live="polite">
        <p className="ac-done" role="status"><i className="ri-mail-check-line" aria-hidden="true" />
          <span><b>Check your email.</b> We sent a sign-in link to {sentTo}. It works for {SIGNUP_LINK_MINUTES} minutes.</span>
        </p>
        <p className="ac-fine">Nothing arrived? Check spam, or come back to the card and try again.</p>
      </div>
    );
  }

  if (phase === 'closed') {
    return (
      <div className="ac-signup">
        <button type="button" className="ac-btn" onClick={() => setPhase('open')}><i className="ri-user-add-line" aria-hidden="true" />Create my account</button>
        <p className="ac-fine">An account keeps what you explored here and lets you pick it up with Ali.</p>
      </div>
    );
  }

  return (
    <form className="ac-form ac-signup" onSubmit={onSubmit} noValidate aria-label="Create my account">
      <p className="ac-lead">Create your account. We email you a sign-in link; no password.</p>
      <label><span className="ac-lbl">Name</span><input value={fields.name} onChange={set('name')} required maxLength={120} autoComplete="name" /></label>
      <label><span className="ac-lbl">Email</span><input type="email" value={fields.email} onChange={set('email')} required maxLength={255} autoComplete="email" /></label>
      <label><span className="ac-lbl">Company <em>(optional)</em></span><input value={fields.company} onChange={set('company')} maxLength={160} autoComplete="organization" /></label>
      {error && <p className="ac-error" role="alert">{error}</p>}
      <button type="submit" className="ac-primary" disabled={phase === 'sending'}>{phase === 'sending' ? 'Sending…' : 'Create my account'}</button>
    </form>
  );
}
