import React, { useCallback, useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { resolveJoinCode } from '../../services/guestCheckinApi';
import { CBCK_CSS } from './classCheckinStyles';
import ColaberryLockup from '../../components/brand/ColaberryLockup';

/**
 * `/join/:code`: the class link short enough to type or read out loud. It finds the cohort's current
 * class and hands over to the check-in page. Public, like check-in; it holds no state of its own.
 */
const JoinClassPage: React.FC = () => {
  const { code = '' } = useParams<{ code: string }>();
  const navigate = useNavigate();
  const [error, setError] = useState<'' | 'unknown' | 'offline'>('');

  const open = useCallback(() => {
    setError('');
    resolveJoinCode(code)
      .then((id) => navigate(`/portal/class-checkin/${id}`, { replace: true }))
      .catch((e: { response?: { status?: number } }) => setError(e?.response?.status === 404 ? 'unknown' : 'offline'));
  }, [code, navigate]);

  useEffect(() => { open(); }, [open]);

  return (
    <div className="cbck-root">
      <style>{CBCK_CSS}</style>
      <main className="cbck-card">
        <div className="cbck-brand"><ColaberryLockup height={32} alt="Colaberry" /></div>
        <div className="cbck-state" aria-live="polite">
          {!error && <><span className="cbck-spin" aria-hidden="true" /><p className="cbck-text">Opening your class…</p></>}
          {error === 'unknown' && (
            <><h1 className="cbck-title">We could not find that class</h1>
              <p className="cbck-text">Check the spelling of the link, or ask your instructor for it again.</p></>
          )}
          {error === 'offline' && (
            <><h1 className="cbck-title">That did not load</h1>
              <p className="cbck-text">Check your connection and try again.</p>
              <button type="button" className="cbck-btn" onClick={open}>Try again</button></>
          )}
        </div>
      </main>
    </div>
  );
};

export default JoinClassPage;
