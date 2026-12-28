import React, { useRef, useState } from 'react';
import { errorMessageOf, submitExchange, type CardContent, type ExchangeRequest, type Interest } from '../../services/aliCardApi';
import { useTap } from './cardTaps';
import QuickSignup from './QuickSignup';

/**
 * The Exchange sheet's body (SC2.2a, kit PC-9; reference/business-card-experience.html "Let's stay connected").
 * Ali's contact comes first and needs nothing from the visitor. Their details are sent only when they tap Exchange.
 * The updates box is separate and starts unticked; follow-up about their own request does not depend on it.
 * An offering's inquiry ("Invite Ali to speak") opens this sheet with that interest already picked; the business
 * question's words arrive as the message. The card-photo option arrives in SC5.5a. No phone field: a public phone
 * field must ask permission to use it (backend consent/__tests__/everyPhoneFormAsksPermission.test.ts), which this
 * sheet does not do yet; email is enough for Ali to follow up.
 * SC8.4: after Exchange, "Create my account" (QuickSignup) is offered, prefilled with what they just typed.
 */
interface Props {
  card: CardContent;
  sessionId: string | null;
  interest: Interest | null;
  message: string;
  vcardHref: string;
}

/** Chip order and wording from the reference page. */
export const INTEREST_CHIPS: Array<{ key: Interest; label: string }> = [
  { key: 'ai_for_business', label: 'AI for my business' },
  { key: 'training', label: 'Corporate training' },
  { key: 'speaking', label: 'Public speaking' },
  { key: 'fde', label: 'Becoming an FDE' },
  { key: 'partnership', label: 'Partnerships' },
  { key: 'staying_connected', label: 'Just staying connected' },
];

type Phase = 'idle' | 'sending' | 'sent';

const newId = (): string => {
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  return c?.randomUUID ? c.randomUUID() : `ex-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
};

export default function ExchangeSheet({ card, sessionId, interest, message, vcardHref }: Props): React.ReactElement {
  const tap = useTap();
  const [fields, setFields] = useState({ name: '', email: '', company: '', linkedin_url: '', message });
  const [picked, setPicked] = useState<Interest[]>(interest ? [interest] : []);
  const [updates, setUpdates] = useState(false);
  const [phase, setPhase] = useState<Phase>('idle');
  const [error, setError] = useState<string | null>(null);
  const attempt = useRef<string | null>(null);

  const set = (k: keyof typeof fields) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>): void => {
    setFields((f) => ({ ...f, [k]: e.target.value }));
  };
  const toggle = (k: Interest): void => setPicked((p) => (p.includes(k) ? p.filter((x) => x !== k) : [...p, k]));

  const onSubmit = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault();
    if (!sessionId) { setError('This visit has ended. Reload the card and try again.'); return; }
    const body: ExchangeRequest = {
      name: fields.name.trim(), email: fields.email.trim(), interests: picked.length > 0 ? picked : ['staying_connected'], updates,
    };
    for (const k of ['company', 'linkedin_url', 'message'] as const) if (fields[k].trim()) body[k] = fields[k].trim();
    attempt.current = attempt.current ?? newId();
    setPhase('sending');
    setError(null);
    try {
      await submitExchange(sessionId, body, attempt.current);
      attempt.current = null;
      tap('exchange_sent');
      setPhase('sent');
    } catch (err) {
      setPhase('idle');
      setError(errorMessageOf(err) ?? 'Your details did not send. Try again.');
    }
  };

  const contact = (
    <div className="ac-mine">
      <a className="ac-btn" href={vcardHref}><i className="ri-contacts-book-line" aria-hidden="true" />Save my contact</a>
      <a className="ac-btn" href={card.identity.linkedin_url} target="_blank" rel="noopener noreferrer"><i className="ri-linkedin-box-line" aria-hidden="true" />LinkedIn</a>
    </div>
  );

  if (phase === 'sent') {
    const first = fields.name.trim().split(/\s+/)[0];
    return (<>
      {contact}
      <p className="ac-done" role="status"><i className="ri-check-line" aria-hidden="true" />Thanks, {first}. I have your details and will follow up.</p>
      <QuickSignup sessionId={sessionId} prefill={{ name: fields.name.trim(), email: fields.email.trim(), company: fields.company.trim() }} />
    </>);
  }

  return (<>
    {contact}
    <form className="ac-form" onSubmit={onSubmit}>
      <label><span className="ac-lbl">Name</span><input value={fields.name} onChange={set('name')} required maxLength={120} autoComplete="name" /></label>
      <label><span className="ac-lbl">Email</span><input type="email" value={fields.email} onChange={set('email')} required maxLength={255} autoComplete="email" /></label>
      <label><span className="ac-lbl">Company <em>(optional)</em></span><input value={fields.company} onChange={set('company')} maxLength={160} autoComplete="organization" /></label>
      <label><span className="ac-lbl">LinkedIn profile URL <em>(optional)</em></span><input type="url" value={fields.linkedin_url} onChange={set('linkedin_url')} maxLength={300} placeholder="https://www.linkedin.com/in/..." /></label>
      <p className="ac-lead" id="ac-interests">Tell me what you&apos;re interested in.</p>
      <div className="ac-chips" role="group" aria-labelledby="ac-interests">
        {INTEREST_CHIPS.map((c) => (
          <button key={c.key} type="button" className="ac-chip" aria-pressed={picked.includes(c.key)} onClick={() => toggle(c.key)}>{c.label}</button>
        ))}
      </div>
      <label><span className="ac-lbl">Anything I should know? <em>(optional)</em></span><textarea value={fields.message} onChange={set('message')} maxLength={1000} /></label>
      <label className="ac-check">
        <input type="checkbox" checked={updates} onChange={(e) => setUpdates(e.target.checked)} />
        <span>Send me occasional updates. Follow-up about my request does not depend on this.</span>
      </label>
      {error && <p className="ac-error" role="alert">{error}</p>}
      <button type="submit" className="ac-primary" disabled={phase === 'sending'}>{phase === 'sending' ? 'Sending…' : 'Exchange information'}</button>
      <p className="ac-fine">You get Ali&apos;s contact either way. Yours is shared only when you tap Exchange.</p>
    </form>
  </>);
}
