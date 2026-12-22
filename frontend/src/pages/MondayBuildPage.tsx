import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import ColaberryLockup from '../components/brand/ColaberryLockup';
import { PHONE_CONSENT_TEXT, SIGNUP_CONSENT_TEXT } from '../config/consentText';
import { fromBrandPage, HEARD_FROM_CHOICES } from '../services/brandPage';
import { fetchMondaySession, signUpForMonday, type MondaySession, type MondaySignupResult } from '../services/mondayBuildApi';
import { getSignupAcquisitionFields } from '../services/utmService';
import { phoneProblem } from '../utils/phone';
import { startPortalSession } from '../utils/startPortalSession';
import { identifyVisitor } from '../utils/tracker';
import { CBOH_CSS } from './openHouseStyles';

/**
 * Sign-up for the Monday build session (BE7.2): the learner's door on the Split the Work page.
 *
 * NOT THE OPEN HOUSE PAGE, which offers a different event, puts people on the Open House list and reports to the Open House
 * ads. This one uses the same look and the same rules (phone required, both permissions unticked and optional, no guessed
 * date) and reports to no ad network.
 *
 * TWO STEPS, SAID PLAINLY. Signing up here makes the account. The seat and the joining link come from that week's Eventbrite
 * page, so the confirmation leads with that button and never says the seat is saved.
 */
const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

function When({ session, loaded }: { session: MondaySession | null; loaded: boolean }): React.ReactElement | null {
  if (!loaded) return null;
  return session ? (
    <div className="cboh-when" data-testid="monday-when">
      <span className="cboh-when-main">{session.date_label} · {session.time_label}</span>
      <span className="cboh-when-sub">{session.title}</span>
    </div>
  ) : (
    <div className="cboh-when cboh-when--tbd" data-testid="monday-when-tbd">
      <span className="cboh-when-main">Next date being confirmed</span>
      <span className="cboh-when-sub">Sign up now and you will find the date in your account.</span>
    </div>
  );
}

function Done({ result }: { result: MondaySignupResult }): React.ReactElement {
  const [blocked, setBlocked] = useState(false);
  const seat = result.session?.registration_url ?? null;
  const { access } = result;
  return (
    <div data-testid="monday-done" role="status">
      <div className="cboh-head">
        <span className="cboh-badge">{seat ? 'One more step' : 'You are signed up'}</span>
        <h1 className="cboh-title">{seat ? 'Now save your seat' : 'Your account is ready'}</h1>
        <p className="cboh-text">
          {seat
            ? 'Your account is ready. Save your seat on Eventbrite, which sends you the joining link.'
            : 'We do not have the next date yet. It will be on the Events page in your account.'}
        </p>
      </div>
      <When session={result.session} loaded />
      {seat && (
        <a className="cboh-btn cboh-btn-block" href={seat} target="_blank" rel="noopener noreferrer" data-testid="monday-seat">
          Save my seat on Eventbrite
        </a>
      )}
      {access && !blocked ? (
        <p className="cboh-foot">
          <button type="button" className="cboh-link" style={{ background: 'none', border: 0, padding: 0, cursor: 'pointer', font: 'inherit' }} data-testid="monday-access"
            onClick={() => { if (!startPortalSession(access.jwt, access.next)) setBlocked(true); }}>
            Open my account
          </button>
        </p>
      ) : (
        <p className="cboh-foot">
          {blocked ? 'This browser would not let us sign you in here. Use the sign-in link we just emailed you.' : <>You already have an account. <Link className="cboh-link" to="/portal/login">Sign in</Link></>}
        </p>
      )}
    </div>
  );
}

interface SignupFields { name: string; email: string; phone: string; marketingOptIn: boolean; phoneConsent: boolean; heardFrom: string }

/** The sign-up request. Split out of MondayBuildPage to keep it under the 100-line ceiling. */
function signupBody(f: SignupFields): Parameters<typeof signUpForMonday>[0] {
  // Read from this page's own address first: it sits outside the layouts that store the campaign tags.
  const utm = getSignupAcquisitionFields();
  return {
    name: f.name.trim(), email: f.email.trim(), phone: f.phone.trim(),
    // Sent only when ticked: an absence records nothing, which is not the same as a refusal.
    ...(f.marketingOptIn ? { marketing_opt_in: true } : {}),
    ...(f.phoneConsent ? { phone_consent: true } : {}),
    ...(utm.utm_source ? { utm_source: utm.utm_source } : {}),
    ...(utm.utm_medium ? { utm_medium: utm.utm_medium } : {}),
    ...(utm.utm_campaign ? { utm_campaign: utm.utm_campaign } : {}),
    page_url: window.location.href.slice(0, 2000),
    ...(f.heardFrom ? { heard_from: f.heardFrom } : {}),
  };
}

function signupErrorText(err: unknown): string {
  const r = (err as { response?: { status?: number } })?.response;
  if (r?.status === 429) return 'That is a few too many tries from here. Please wait a few minutes and try again.';
  return r?.status === 400 ? 'Please check your name, email and phone number.' : 'Could not sign you up just now. Please try again.';
}

function MondayBuildPage(): React.ReactElement {
  const [session, setSession] = useState<MondaySession | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [phoneConsent, setPhoneConsent] = useState(false);
  const [marketingOptIn, setMarketingOptIn] = useState(false);
  const [heardFrom, setHeardFrom] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<MondaySignupResult | null>(null);
  const [ask] = useState(() => fromBrandPage());

  useEffect(() => {
    let alive = true;
    void fetchMondaySession().then((s) => { if (alive) { setSession(s); setLoaded(true); } });
    return () => { alive = false; };
  }, []);

  const submit = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault();
    setError('');
    if (!name.trim()) { setError('Please enter your name.'); return; }
    if (!EMAIL_RE.test(email.trim())) { setError('Please enter a valid email.'); return; }
    const bad = phoneProblem(phone);
    if (bad) { setError(bad); return; }
    setSending(true);
    try {
      const res = await signUpForMonday(signupBody({ name, email, phone, marketingOptIn, phoneConsent, heardFrom }));
      try {
        identifyVisitor(email.trim(), { name: name.trim(), metadata: { source_form: 'monday_build' } });
      } catch { /* tracking must never break a sign-up */ }
      setResult(res);
      window.scrollTo?.({ top: 0 });
    } catch (err) {
      setError(signupErrorText(err));
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="cboh-root">
      <style>{CBOH_CSS}</style>
      <main className="cboh-card">
        <div className="cboh-brand"><ColaberryLockup height={34} alt="Colaberry" /></div>
        {result ? <Done result={result} /> : (
          <>
            <div className="cboh-head">
              <span className="cboh-badge">Every Monday, live</span>
              <h1 className="cboh-title">Join the Monday build</h1>
              <p className="cboh-text">One everyday problem, fixed live with an AI agent. Follow along on your own computer. $0, no card needed.</p>
            </div>
            <When session={session} loaded={loaded} />
            <form className="cboh-form" onSubmit={submit} noValidate>
              <label className="cboh-label" htmlFor="mb-name">Full name</label>
              <input id="mb-name" className="cboh-input" type="text" autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} disabled={sending} />
              <label className="cboh-label" htmlFor="mb-email">Email</label>
              <input id="mb-email" className="cboh-input" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} disabled={sending} />
              <label className="cboh-label" htmlFor="mb-phone">Phone number</label>
              <input id="mb-phone" className="cboh-input" type="tel" autoComplete="tel" inputMode="tel" placeholder="(555) 555-5555" value={phone}
                onChange={(e) => setPhone(e.target.value)} disabled={sending} required />
              <label className="cboh-consent" htmlFor="mb-phone-consent">
                <input id="mb-phone-consent" className="cboh-check" type="checkbox" checked={phoneConsent} onChange={(e) => setPhoneConsent(e.target.checked)} disabled={sending} />
                <span>{PHONE_CONSENT_TEXT}</span>
              </label>
              <label className="cboh-consent" htmlFor="mb-consent">
                <input id="mb-consent" className="cboh-check" type="checkbox" checked={marketingOptIn} onChange={(e) => setMarketingOptIn(e.target.checked)} disabled={sending} />
                <span>{SIGNUP_CONSENT_TEXT}</span>
              </label>
              {ask && (
                <>
                  <label className="cboh-label" htmlFor="mb-heard">What brought you here? (optional)</label>
                  <select id="mb-heard" className="cboh-input" value={heardFrom} onChange={(e) => setHeardFrom(e.target.value)} disabled={sending}>
                    <option value="">Choose one</option>
                    {HEARD_FROM_CHOICES.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
                  </select>
                </>
              )}
              {error && <div className="cboh-error" role="alert">{error}</div>}
              <button className="cboh-btn" type="submit" disabled={sending}>{sending ? 'Signing you up…' : 'Join the Monday build'}</button>
              <p className="cboh-fine">This makes your $0 account. The next step saves your seat.</p>
            </form>
            <p className="cboh-foot">Already have an account? <Link className="cboh-link" to="/portal/login">Sign in</Link></p>
          </>
        )}
      </main>
    </div>
  );
}

export default MondayBuildPage;
