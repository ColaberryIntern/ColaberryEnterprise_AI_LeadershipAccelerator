import React, { useCallback, useRef, useState } from 'react';
import { useSearchParams, useNavigate } from 'react-router-dom';
import { useParticipantAuth } from '../../contexts/ParticipantAuthContext';
import portalApi from '../../utils/portalApi';
import { safeNextPath } from '../../utils/safeNextPath';
import { rememberForCheckin } from '../../services/guestCheckinApi';
import { fetchSettings } from '../../services/portalSettingsApi';
import { defaultLanding } from './portalLanding';
import { resolveVerifyBrand } from './loginBrand';

/** A server fault is never shown raw ("Internal server error"): it reads as the link being broken. */
function verifyErrorText(err: { response?: { status?: number; data?: { error?: string } } }): string {
  const status = err.response?.status ?? 0;
  if (status >= 500 || !err.response) return VERIFY_UNAVAILABLE;
  return err.response?.data?.error || USED_OR_ENDED;
}

/** A server fault or no answer did not spend the link, so the same button may be pressed again. */
export const VERIFY_UNAVAILABLE = 'We could not check this link just now. Please try again.';

/** The server's own sentence for a used or expired link (participantController.handleVerifyMagicLink). */
export const USED_OR_ENDED = 'This link has been used or has ended. Send me a new one.';

type Phase = 'ready' | 'signing' | 'failed';

/**
 * The page every portal sign-in email opens. SC8.3a (R5_DESIGN_NOTE.md D2): a link works ONCE, so this page no longer
 * signs in on load (an email scanner opening the link would spend it). It shows one "Sign in" button, which POSTs the
 * token; a ref guards the call so a double tap or React StrictMode cannot spend it twice. It names no email, so no
 * lookup is needed. A used or expired link shows the new-link page, unless this browser is already signed in (a second
 * link from the same email, or a re-clicked one): then it simply continues to where the link was going.
 */
function PortalVerifyPage() {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const { login, isAuthenticated } = useParticipantAuth();
  const token = searchParams.get('token');
  const [error, setError] = useState(token ? '' : 'No verification token provided.');
  const [phase, setPhase] = useState<Phase>(token ? 'ready' : 'failed');
  const spent = useRef(false);

  // A failed link keeps `next`, so "Email me a new link" still lands back on, for example, the class check-in page.
  const nextParam = safeNextPath(searchParams.get('next'));
  const retryLoginHref = nextParam ? `/portal/login?next=${encodeURIComponent(nextParam)}` : '/portal/login';
  // Enterprise Client links (next=/portal/client) get the Colaberry Enterprise look; student
  // links keep today's. See resolveVerifyBrand.
  const brand = resolveVerifyBrand(nextParam);
  const enterprise = brand === 'enterprise';
  const accent = enterprise ? '#2E6A86' : '#FB2832';

  // Where a signed-in person goes: the link's own destination (for example the class check-in page a student reached
  // by scanning the room QR), else the account's default landing (Today; an Enterprise Client's build dashboard).
  const goOn = useCallback((): Promise<void> | void => {
    if (nextParam) { navigate(nextParam, { replace: true }); return undefined; }
    return fetchSettings()
      .then((s) => navigate(defaultLanding(s), { replace: true }))
      .catch(() => navigate(defaultLanding(null), { replace: true }));
  }, [navigate, nextParam]);

  const signIn = useCallback(() => {
    if (!token || spent.current) return;
    spent.current = true;
    setPhase('signing');
    portalApi.post('/api/portal/verify', { token })
      .then((res) => {
        login(res.data.jwt);
        rememberForCheckin(nextParam, res.data.enrollment);
        return goOn();
      })
      .catch((err) => {
        const status: number = err?.response?.status ?? 0;
        if (isAuthenticated && status === 401) { void goOn(); return; }
        setError(verifyErrorText(err));
        // A server fault or no answer did not spend the link (the UPDATE never ran or never committed): the same
        // button may try again. A 401 (used, ended or unknown) is final: the new-link page.
        if (status >= 500 || status === 0) { spent.current = false; setPhase('ready'); return; }
        setPhase('failed');
      });
  }, [goOn, isAuthenticated, login, nextParam, token]);

  return (
    <div className="min-vh-100 d-flex flex-column align-items-center justify-content-center" data-brand={brand}
      style={{ background: enterprise ? '#F8F8F7' : 'var(--color-bg-alt)' }}>
      {enterprise ? (
        // The same Enterprise lockup the client emails and the client site show.
        <img src="/colaberry-enterprise-lockup.png" alt="Colaberry Enterprise" width={224} height={32}
          style={{ display: 'block', width: 224, height: 'auto', marginBottom: 24 }} />
      ) : null}
      <div className="card border-0 shadow-sm" style={{ maxWidth: 440, width: '100%', ...(enterprise ? { border: '1px solid #E4E4E3', borderRadius: 8 } : {}) }}>
        <div className="card-body p-4 p-md-5 text-center">
          {phase !== 'failed' ? (
            <>
              <h2 className="h5 fw-semibold">{enterprise ? 'Open your AI project' : 'Sign in to Colaberry'}</h2>
              <p className="text-muted small">This link signs you in once.</p>
              {error && <p className="small" role="alert" style={{ color: 'var(--color-secondary)' }}>{error}</p>}
              <button type="button" className="btn" onClick={signIn} disabled={phase === 'signing'}
                style={{ background: accent, borderColor: accent, color: '#fff', minWidth: 160, ...(enterprise ? { borderRadius: 8 } : {}) }}>
                {phase === 'signing' ? (
                  <><span className="spinner-border spinner-border-sm me-2" role="status" aria-hidden="true" />Signing you in</>
                ) : 'Sign in'}
              </button>
            </>
          ) : (
            <>
              <div className="mb-3">
                <span className="d-inline-flex align-items-center justify-content-center rounded-circle"
                  style={{ width: 56, height: 56, background: enterprise ? '#EAF2F6' : '#f8d7da' }}>
                  <i className="bi bi-exclamation-triangle" style={{ fontSize: 28, color: enterprise ? accent : 'var(--color-secondary)' }}></i>
                </span>
              </div>
              <h2 className="h5 fw-semibold">{enterprise ? 'This sign-in link did not work' : 'This link did not work'}</h2>
              <p className="text-muted small">{error}</p>
              {/*
                Name the commonest causes, because the sentence above cannot. SC8.3a: each link works once, so a used
                link is now the commonest; requesting a link also replaces the previous one. Support ticket 20336934:
                one student clicked a single superseded link 16 times; nothing here told her it could never work.
              */}
              <p className="text-muted small mb-3">
                Each link works once. Asked for more than one? Only the <strong>newest</strong> email works.
              </p>
              <a href={retryLoginHref} className="btn btn-sm" style={{ background: accent, borderColor: accent, color: '#fff', ...(enterprise ? { borderRadius: 8 } : {}) }}>
                {enterprise ? 'Email me a new link' : 'Send me a new one'}
              </a>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

export default PortalVerifyPage;
