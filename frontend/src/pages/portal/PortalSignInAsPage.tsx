import React, { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useParticipantAuth } from '../../contexts/ParticipantAuthContext';
import { safeNextPath } from '../../utils/safeNextPath';

/**
 * Landing for the admin one-click "sign in as this person" link (SC8.3a, R5_DESIGN_NOTE.md D2; backend
 * acceleratorService.getPortalLoginUrl). Sign-in links now work once, so that link no longer reuses the person's own
 * portal_token: it carries a 1-hour participant session in the URL HASH (`#t=...`, kept out of query strings, server
 * logs and referrers). Unlike /portal/view-as (read-only, tab-scoped), this stores it as a full session with login(),
 * the same as signing in through a link did, scrubs it from the address bar, and goes on to `#next=` (portal paths
 * only, via safeNextPath) or Today. A ref stops StrictMode's second effect from storing it twice.
 */
export default function PortalSignInAsPage() {
  const navigate = useNavigate();
  const { login } = useParticipantAuth();
  const [error, setError] = useState('');
  const ran = useRef(false);

  useEffect(() => {
    if (ran.current) return;
    ran.current = true;
    const hash = window.location.hash || '';
    const match = hash.match(/(?:^#|&)t=([^&]+)/);
    const token = match ? decodeURIComponent(match[1]) : '';
    if (!token) { setError('This sign-in link is incomplete. Ask for a new one.'); return; }
    const nextMatch = hash.match(/(?:^#|&)next=([^&]+)/);
    const dest = safeNextPath(nextMatch ? decodeURIComponent(nextMatch[1]) : '') ?? '/portal/today';
    login(token);
    try { window.history.replaceState(null, '', dest); } catch { /* non-fatal: the token is already stored */ }
    navigate(dest, { replace: true });
  }, [login, navigate]);

  return (
    <div className="min-vh-100 d-flex align-items-center justify-content-center" style={{ background: 'var(--color-bg-alt)' }}>
      <div className="card border-0 shadow-sm" style={{ maxWidth: 440, width: '100%' }}>
        <div className="card-body p-4 p-md-5 text-center">
          {error ? (
            <>
              <h2 className="h5 fw-semibold">Could not sign in</h2>
              <p className="text-muted small" role="alert">{error}</p>
            </>
          ) : (
            <>
              <div className="spinner-border mb-3" style={{ color: 'var(--color-primary)' }} role="status">
                <span className="visually-hidden">Signing in</span>
              </div>
              <h2 className="h5 fw-semibold">Signing in</h2>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
