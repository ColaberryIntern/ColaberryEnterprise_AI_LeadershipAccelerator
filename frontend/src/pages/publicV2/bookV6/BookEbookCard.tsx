import React, { useEffect, useRef, useState } from 'react';
import { Ic } from '../../../components/publicV2/chrome/chromeParts';
import { PHONE_CONSENT_TEXT } from '../../../config/consentText';
import api from '../../../utils/api';
import { identifyVisitor } from '../../../utils/tracker';
import { css } from '../homeV6/homeV6Css';
import { EBOOK_FORM_TYPE, EBOOK_URL, EMPTY_EBOOK, EbookFields, ebookIsServed, ebookLeadPayload, ebookProblems } from './ebookLead';

/**
 * The e-book panel in the author band (kit book.html `#copy`, his `c-panel`).
 *
 * LIVE BEHAVIOR KEPT OVER HIS COPY. His panel always reads "Coming soon". The live page asks the
 * server whether the PDF is there (ebookIsServed) and, once it is, shows the request form; it is
 * there today, so the live page shows the form. That stays: until the file answers as a PDF the
 * panel is his "Coming soon" word for word, and after that it is the live form in his field
 * markup (b-field, b-input, b-choice, b-error-text, b-alert). Names, ids, rules and wording are
 * the live form's (BookV2.ebook.test.tsx pins them).
 *
 * One hardening: a second submit while the first is in flight sends nothing (one-send guard, as
 * on /demo-pilot), so a double click makes one lead.
 */

const S = {
  form: css('display: flex; flex-direction: column; gap: var(--space-4); margin: 0'),
  flush: css('margin: 0'),
  grid: css('display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 200px), 1fr)); gap: var(--space-4)'),
  field: css('max-width: none'),
  smsConsent: css('align-items: flex-start; font-size: 13px; line-height: 1.5; color: var(--fg-muted)'),
  smsBox: css('margin-top: 2px'),
  agree: css('font-size: 14px'),
};

const Opt = (): React.ReactElement => <span className="b-label__opt">optional</span>;

function Err({ text, id }: { text?: string; id: string }): React.ReactElement | null {
  if (!text) return null;
  return <p className="b-error-text" id={id}><Ic name="i-alert" /><span>{text}</span></p>;
}

type Change = (e: React.ChangeEvent<HTMLInputElement>) => void;

function Field({ id, name, label, value, error, onChange, extra = {} }: {
  id: string; name: keyof EbookFields; label: React.ReactNode; value: string; error?: string; onChange: Change;
  extra?: React.InputHTMLAttributes<HTMLInputElement>;
}): React.ReactElement {
  return (
    <div className="b-field" style={S.field}>
      <label htmlFor={id}>{label}</label>
      <input className="b-input" id={id} name={name} value={value} onChange={onChange} aria-invalid={Boolean(error)} aria-describedby={error ? `${id}-err` : undefined} {...extra} />
      <Err text={error} id={`${id}-err`} />
    </div>
  );
}

function EbookDone({ name }: { name: string }): React.ReactElement {
  return (
    <div role="status">
      <p className="c-label">The e-book</p>
      <h3>Your copy is ready.</h3>
      <p className="c-muted">Thank you, {name.trim().split(/\s+/)[0]}. The e-book is a PDF; download it below.</p>
      <div className="b-btn-row">
        <a className="b-btn" href={EBOOK_URL} download>Download the e-book<Ic name="i-arrow" cls="b-icon b-icon--sm b-icon--trail" /></a>
      </div>
    </div>
  );
}

function EbookForm(): React.ReactElement {
  const [form, setForm] = useState<EbookFields>(EMPTY_EBOOK);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [submitting, setSubmitting] = useState(false);
  const [serverError, setServerError] = useState('');
  const [done, setDone] = useState(false);
  const sending = useRef(false);

  const change: Change = (e) => {
    const { name, value, type, checked } = e.target;
    setForm((f) => ({ ...f, [name]: type === 'checkbox' ? checked : value }));
    setErrors((er) => {
      if (!er[name]) return er;
      const next = { ...er };
      delete next[name];
      return next;
    });
  };

  const submit = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault();
    if (sending.current) return;
    setServerError('');
    const problems = ebookProblems(form);
    if (Object.keys(problems).length > 0) {
      setErrors(problems);
      return;
    }
    sending.current = true;
    setSubmitting(true);
    try {
      await api.post('/api/leads', ebookLeadPayload(form, window.location.href));
      identifyVisitor(form.email.trim(), {
        name: form.fullName.trim(),
        company: form.company.trim() || undefined,
        phone: form.phone.trim(),
        metadata: { source_form: EBOOK_FORM_TYPE, title: form.role.trim() || undefined },
      });
      setDone(true);
    } catch {
      setServerError('That did not send. Please try again, or email info@colaberry.com and we will send it.');
    } finally {
      sending.current = false;
      setSubmitting(false);
    }
  };

  if (done) return <EbookDone name={form.fullName} />;

  return (
    <form onSubmit={submit} noValidate aria-labelledby="bk-copy-h" style={S.form}>
      <div>
        <p className="c-label">The e-book</p>
        <h3 id="bk-copy-h">Get your copy</h3>
        <p className="c-muted" style={S.flush}>Tell us who you are and the electronic edition is yours to download straight away. The paperback is not part of this offer.</p>
      </div>
      <Field id="bk-name" name="fullName" label="Full name" value={form.fullName} error={errors.fullName} onChange={change} extra={{ autoComplete: 'name' }} />
      <Field id="bk-email" name="email" label="Work email" value={form.email} error={errors.email} onChange={change} extra={{ type: 'email', autoComplete: 'email' }} />
      <div style={S.grid}>
        <Field id="bk-company" name="company" label={<>Company <Opt /></>} value={form.company} onChange={change} extra={{ autoComplete: 'organization' }} />
        <Field id="bk-role" name="role" label={<>Your role <Opt /></>} value={form.role} onChange={change} extra={{ autoComplete: 'organization-title' }} />
      </div>
      <Field id="bk-phone" name="phone" label="Phone" value={form.phone} error={errors.phone} onChange={change} extra={{ type: 'tel', inputMode: 'tel', autoComplete: 'tel', required: true }} />
      {/* Always shown beside the phone (PH1), unticked, never required. */}
      <label className="b-choice" htmlFor="bk-phone-consent" style={S.smsConsent}>
        <input type="checkbox" id="bk-phone-consent" name="phoneConsent" checked={form.phoneConsent} onChange={change} style={S.smsBox} />
        {PHONE_CONSENT_TEXT}
      </label>
      <label className="b-choice" htmlFor="bk-consent" style={S.agree}>
        <input
          type="checkbox"
          id="bk-consent"
          name="consentContact"
          checked={form.consentContact}
          onChange={change}
          aria-invalid={Boolean(errors.consentContact)}
          aria-describedby={errors.consentContact ? 'bk-consent-err' : undefined}
        />
        I agree that Colaberry may contact me about this request.
      </label>
      <Err text={errors.consentContact} id="bk-consent-err" />
      {serverError ? (
        <div className="b-alert b-alert--danger" role="alert">
          <Ic name="i-alert" />
          <div className="b-alert__body">{serverError}</div>
        </div>
      ) : null}
      <button className="b-btn b-btn--block" type="submit" disabled={submitting} aria-busy={submitting || undefined}>
        {submitting ? <><Ic name="i-load" />Sending…</> : <>Get the e-book<Ic name="i-arrow" cls="b-icon b-icon--trail" /></>}
      </button>
    </form>
  );
}

/** His "Coming soon" until the PDF answers as a PDF, then the live form. */
export default function BookEbookCard(): React.ReactElement {
  const [ready, setReady] = useState<boolean | null>(null);
  useEffect(() => {
    let live = true;
    ebookIsServed().then((ok) => {
      if (live) setReady(ok);
    });
    return () => {
      live = false;
    };
  }, []);

  return (
    <div className="c-panel" id="cbv2-book-copy" aria-busy={ready === null || undefined}>
      {ready ? <EbookForm /> : (
        <>
          <p className="c-label">The e-book</p>
          <h3>Coming soon</h3>
          <p className="c-muted">The electronic edition of Trust Before Intelligence will be available here shortly.</p>
        </>
      )}
    </div>
  );
}
