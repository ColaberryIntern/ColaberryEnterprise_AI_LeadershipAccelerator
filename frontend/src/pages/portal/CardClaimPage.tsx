import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link, Navigate, useLocation, useNavigate, useParams } from 'react-router-dom';
import { useParticipantAuth } from '../../contexts/ParticipantAuthContext';
import { loginHrefPreserving } from '../../utils/portalLoginHref';
import { CLAIM_CONTINUE_PATH, CLAIM_MESSAGES, claimCardSession, claimOutcome, type ClaimOutcome } from '../../services/cardClaimApi';

/**
 * SC8.4: where the card's sign-in email lands (/portal/client/card/:sessionId, after PortalVerifyPage signs the person
 * in and honors next). It claims the card visit for this account ONCE (a ref guard: React StrictMode runs effects
 * twice), then continues to the client site. A visit started with another email (403) or joined to another account
 * (409) is explained, with a way on. Without this page nothing is claimed: no other page calls the claim.
 *
 * It guards itself instead of sitting under PortalProtectedRoute, which drops the destination on its way to sign-in
 * and can ask for a phone number first (the claim must not wait on that). Signed out: the sign-in page with this
 * page as next, so the claim still happens after signing in.
 */
const CardClaimPage: React.FC = () => {
  const { sessionId = '' } = useParams<{ sessionId: string }>();
  const { isAuthenticated } = useParticipantAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const [outcome, setOutcome] = useState<ClaimOutcome | null>(null);
  const ran = useRef(false);

  const claim = useCallback(() => {
    setOutcome(null);
    claimCardSession(sessionId)
      .then(() => navigate(CLAIM_CONTINUE_PATH, { replace: true }))
      .catch((err: unknown) => {
        const next = claimOutcome((err as { response?: { status?: number } })?.response?.status ?? 0);
        if (next === 'continue') navigate(CLAIM_CONTINUE_PATH, { replace: true });
        else setOutcome(next);
      });
  }, [navigate, sessionId]);

  useEffect(() => {
    if (!isAuthenticated || ran.current) return;
    ran.current = true;
    claim();
  }, [claim, isAuthenticated]);

  if (!isAuthenticated) return <Navigate to={loginHrefPreserving(location.pathname)} replace />;

  return (
    <div className="min-vh-100 d-flex align-items-center justify-content-center" style={{ background: 'var(--color-bg-alt)' }}>
      <div className="card border-0 shadow-sm" style={{ maxWidth: 460, width: '100%' }}>
        <div className="card-body p-4 p-md-5 text-center">
          {outcome === null || outcome === 'continue' ? (
            <>
              <div className="spinner-border mb-3" style={{ color: 'var(--color-primary)' }} role="status">
                <span className="visually-hidden">Linking your card visit</span>
              </div>
              <h1 className="h5 fw-semibold">Linking your card visit</h1>
            </>
          ) : (
            <>
              <h1 className="h5 fw-semibold">Your account is ready</h1>
              <p className="text-muted small" role="alert">{CLAIM_MESSAGES[outcome]}</p>
              <div className="d-flex gap-2 justify-content-center">
                {outcome === 'retry' && <button type="button" className="btn btn-outline-secondary btn-sm" onClick={claim}>Try again</button>}
                <Link className="btn btn-primary btn-sm" to={CLAIM_CONTINUE_PATH} replace>Continue to your account</Link>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};

export default CardClaimPage;
