import React, { useRef, useState } from 'react';
import type { BlueprintDetails, BlueprintInputs, SavedLink } from '../../services/aliCardApi';
import { errorMessageOf } from '../../services/aliCardApi';
import { detailsOf, detailsProblem, EMAIL_LINES, fullLink, sameInputs, SAVE_LINE, untilLabel } from '../../pages/ali/blueprintLinkView';
import { useTap } from './cardTaps';
import QuickSignup from './QuickSignup';

/**
 * SC4.4 "Get my AI Blueprint": save the blueprint to a private link, optionally emailed (kit PC-10). Opens under the
 * blueprint's actions. Name and email are both optional; an email needs a name. After saving it shows the link (open
 * and copy), the date it stays open until, and what happened to the email. A failed email keeps the link and offers
 * "Send again", which the server sends at most once. Moving a slider after saving says so and offers to update the
 * link, which keeps the same address.
 * SC8.4: with signupSessionId (the live card, not the saved page), the saved state also offers "Create my account"
 * (QuickSignup), prefilled with the name and email given here. Saving without an account is unchanged.
 */
interface Props {
  inputs: BlueprintInputs;
  onSave: (inputs: BlueprintInputs, details: BlueprintDetails) => Promise<SavedLink>;
  origin?: string;
  signupSessionId?: string | null;
}

interface Saved { link: SavedLink; inputs: BlueprintInputs; details: BlueprintDetails }

const FAILED = 'That did not go through. Try again.';

export default function GetBlueprint({ inputs, onSave, origin = window.location.origin, signupSessionId }: Props): React.ReactElement {
  const tap = useTap();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<Saved | null>(null);
  const [copied, setCopied] = useState(false);
  const nameRef = useRef<HTMLInputElement>(null);

  const save = async (details: BlueprintDetails): Promise<void> => {
    setBusy(true); setError(null); setCopied(false);
    try {
      const link = await onSave(inputs, details);
      setSaved({ link, inputs, details });
    } catch (err) {
      setError(errorMessageOf(err) ?? FAILED);
    } finally {
      setBusy(false);
    }
  };

  const submit = (e: React.FormEvent): void => {
    e.preventDefault();
    const problem = detailsProblem(name, email);
    if (problem) { setError(problem); nameRef.current?.focus(); return; }
    void save(detailsOf(name, email));
  };

  const copy = async (url: string): Promise<void> => {
    tap('copy_link');
    try { await navigator.clipboard.writeText(url); setCopied(true); } catch { setError('Copy did not work here. Press and hold the link to copy it.'); }
  };

  if (saved) {
    const url = fullLink(origin, saved.link.path);
    const until = untilLabel(saved.link.expires_at);
    const emailLine = EMAIL_LINES[saved.link.email];
    const stale = !sameInputs(saved.inputs, inputs);
    return (
      <div className="ac-getbp" aria-live="polite">
        <div className="ac-done"><i className="ri-lock-line" aria-hidden="true" /><div>
          <b>Your private link</b>
          <a className="ac-bplink" href={url}>{url}</a>
          {until && <span className="ac-fine">It stays open until {until}.</span>}
        </div></div>
        <div className="ac-ctas">
          <button type="button" className="ac-btn" onClick={() => { void copy(url); }}><i className="ri-file-copy-line" aria-hidden="true" />{copied ? 'Copied' : 'Copy link'}</button>
          {saved.link.email === 'not_sent' && (
            <button type="button" className="ac-btn" disabled={busy} onClick={() => { void save(saved.details); }}><i className="ri-mail-send-line" aria-hidden="true" />Send again</button>
          )}
          {stale && (
            <button type="button" className="ac-btn" disabled={busy} onClick={() => { void save(saved.details); }}><i className="ri-refresh-line" aria-hidden="true" />Update my link</button>
          )}
        </div>
        {emailLine && <p className={saved.link.email === 'sent' ? 'ac-fine' : 'ac-error'} role={saved.link.email === 'sent' ? undefined : 'alert'}>{emailLine}</p>}
        {stale && <p className="ac-fine">Your numbers changed since you saved. Update the link to keep the new ones.</p>}
        {error && <p className="ac-error" role="alert">{error}</p>}
        {signupSessionId && <QuickSignup sessionId={signupSessionId} prefill={{ name: saved.details.name, email: saved.details.email }} />}
      </div>
    );
  }

  return (
    <form className="ac-form ac-getbp" onSubmit={submit} noValidate>
      <p className="ac-lead">{SAVE_LINE}</p>
      <label><span className="ac-lbl">Name <em>(optional)</em></span><input ref={nameRef} value={name} onChange={(e) => setName(e.target.value)} maxLength={120} autoComplete="name" /></label>
      <label><span className="ac-lbl">Email <em>(optional)</em></span><input type="email" value={email} onChange={(e) => setEmail(e.target.value)} maxLength={255} autoComplete="email" /></label>
      {error && <p className="ac-error" role="alert">{error}</p>}
      <button type="submit" className="ac-primary" disabled={busy}>{busy ? 'Saving' : email.trim() ? 'Save and email me the link' : 'Save my blueprint'}</button>
    </form>
  );
}
