import React, { useEffect, useState } from 'react';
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
  if (status >= 500 || !err.response) return 'We could not check this link just now. Please request a new one.';
  return err.response?.data?.error || 'Invalid or expired link. Please request a new one.';
}

function PortalVerifyPage() {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const { login } = useParticipantAuth();
  const [error, setError] = useState('');
  const [verifying, setVerifying] = useState(true);

  // A verify call can fail on a stale/expired token (e.g. a student requested
  // a second link, silently invalidating the first, then clicked the old
  // email). "Request New Link" must carry the same `next` through to
  // PortalLoginPage so a retry still lands back on the class check-in page
  // instead of silently losing the QR intent — same rationale as the happy
  // path below.
  const nextParam = safeNextPath(searchParams.get('next'));
  const retryLoginHref = nextParam ? `/portal/login?next=${encodeURIComponent(nextParam)}` : '/portal/login';
  // Enterprise Client links (next=/portal/client) get the Colaberry Enterprise look; student
  // links keep today's. See resolveVerifyBrand.
  const brand = resolveVerifyBrand(nextParam);
  const enterprise = brand === 'enterprise';
  const accent = enterprise ? '#2E6A86' : '#FB2832';

  useEffect(() => {
    const token = searchParams.get('token');
    if (!token) {
      setError('No verification token provided.');
      setVerifying(false);
      return;
    }

    portalApi.get(`/api/portal/verify?token=${token}`)
      .then((res) => {
        login(res.data.jwt);
        // Honour an explicit post-login destination when the sign-in was started
        // from a specific page — today that is the class check-in page a student
        // reached by scanning the room QR. Without this the QR flow dead-ends on
        // Today and attendance is silently never recorded.
        //
        // Otherwise land on Today — the student's daily command center (your day,
        // next step, schedule, streak). This is the ONE universal post-login and
        // post-signup home for every account (PortalFreeSignupPage lands here
        // too). The build/requirements wizard is never forced; it opens only when
        // the user explicitly starts a project from Projects.
        // W45: an Enterprise Client (booked a demo pilot) lands on their build dashboard instead.
        const next = safeNextPath(searchParams.get('next'));
        rememberForCheckin(next, res.data.enrollment);
        if (next) { navigate(next, { replace: true }); return undefined; }
        return fetchSettings()
          .then((s) => navigate(defaultLanding(s), { replace: true }))
          .catch(() => navigate(defaultLanding(null), { replace: true }));
      })
      .catch((err) => {
        setError(verifyErrorText(err));
        setVerifying(false);
      });
  }, [searchParams, login, navigate]);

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
          {verifying && !error ? (
            <>
              <div className="spinner-border mb-3" style={{ color: accent }} role="status">
                <span className="visually-hidden">Verifying...</span>
              </div>
              <h2 className="h5 fw-semibold">{enterprise ? 'Opening your AI project' : 'Verifying Your Access'}</h2>
              <p className="text-muted small">Please wait while we sign you in...</p>
            </>
          ) : (
            <>
              <div className="mb-3">
                <span className="d-inline-flex align-items-center justify-content-center rounded-circle"
                  style={{ width: 56, height: 56, background: enterprise ? '#EAF2F6' : '#f8d7da' }}>
                  <i className="bi bi-exclamation-triangle" style={{ fontSize: 28, color: enterprise ? accent : 'var(--color-secondary)' }}></i>
                </span>
              </div>
              <h2 className="h5 fw-semibold">{enterprise ? 'This sign-in link did not work' : 'Verification Failed'}</h2>
              <p className="text-muted small">{error}</p>
              {/*
                Name the commonest cause, because the message above cannot.
                One portal_token is stored per enrollment, so requesting a link
                silently kills the previous one, and every failure mode returns
                the same sentence. "Request a new one" is then the worst
                possible advice to a student who will go back to the email she
                already has open and click it again.

                Support ticket 20336934: one student clicked a single
                superseded link 16 times across 10 issued links. Nothing on
                this page told her the older emails could never work.
              */}
              {enterprise ? (
                <p className="text-muted small mb-3">
                  Asked for more than one link? Only the <strong>newest</strong> email works.
                  Open the most recent email from Colaberry Enterprise AI before requesting another.
                </p>
              ) : (
                <p className="text-muted small mb-3">
                  Asked for more than one link? Only the <strong>newest</strong> email works.
                  Open the most recent <em>Your Portal Access Link</em> email before requesting another.
                </p>
              )}
              <a href={retryLoginHref} className="btn btn-sm" style={{ background: accent, borderColor: accent, color: '#fff', ...(enterprise ? { borderRadius: 8 } : {}) }}>
                {enterprise ? 'Email me a new link' : 'Request New Link'}
              </a>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

export default PortalVerifyPage;
