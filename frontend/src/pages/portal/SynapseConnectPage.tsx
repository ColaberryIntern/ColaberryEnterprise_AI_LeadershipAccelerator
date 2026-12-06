import React, { useEffect, useRef, useState } from 'react';
import { useParams } from 'react-router-dom';
import { useParticipantAuth } from '../../contexts/ParticipantAuthContext';
import { approveSynapseHandoff, groupCode, synapseConnectError, type SynapseHandoff } from '../../services/synapseConnectApi';

// SYNAPSE School sign-in (SE1.1, CC-20261205-sch1). The portal magic link from VS Code lands here AFTER the portal has
// signed the student in to the website (PortalVerifyPage honors next=/portal/synapse/connect/<id>). This page asks for the
// one-time code for THIS browser, opens the student's own VS Code with it, and shows it to type in if the browser blocks
// vscode:// links. The code is single use, so a ref guard stops React StrictMode's double effect from spending it twice.
const SynapseConnectPage: React.FC = () => {
  const { id = '' } = useParams<{ id: string }>();
  const { isAuthenticated } = useParticipantAuth();
  const [handoff, setHandoff] = useState<SynapseHandoff | null>(null);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);
  const ran = useRef(false);

  useEffect(() => {
    if (ran.current) return;
    if (!isAuthenticated) { setError(synapseConnectError(401)); return; }
    ran.current = true;
    approveSynapseHandoff(id)
      .then((h) => { setHandoff(h); window.location.href = h.vscodeUrl; })
      .catch((e) => setError(synapseConnectError(e?.response?.status)));
  }, [id, isAuthenticated]);

  const copy = () => {
    if (!handoff) return;
    navigator.clipboard?.writeText(handoff.code).then(() => setCopied(true), () => setCopied(false));
  };

  return (
    <div className="min-vh-100 d-flex align-items-center justify-content-center" style={{ background: 'var(--color-bg-alt)' }}>
      <div className="card border-0 shadow-sm" style={{ maxWidth: 460, width: '100%' }}>
        <div className="card-body p-4 p-md-5 text-center">
          {error ? (
            <>
              <h1 className="h5 fw-semibold">SYNAPSE is not signed in yet</h1>
              <p className="text-muted small mb-0" role="alert">{error}</p>
            </>
          ) : !handoff ? (
            <>
              <div className="spinner-border mb-3" style={{ color: 'var(--color-primary)' }} role="status">
                <span className="visually-hidden">Signing SYNAPSE in</span>
              </div>
              <h1 className="h5 fw-semibold">Signing SYNAPSE in</h1>
            </>
          ) : (
            <>
              <h1 className="h5 fw-semibold">Opening VS Code</h1>
              <p className="text-muted small">If VS Code did not open, type this code into SYNAPSE. It works once, for 5 minutes.</p>
              <div className="fs-3 fw-bold my-3" style={{ fontFamily: 'var(--font-mono, monospace)', letterSpacing: '0.12em' }} aria-label={`Code ${handoff.code.split('').join(' ')}`}>
                {groupCode(handoff.code)}
              </div>
              <div className="d-flex gap-2 justify-content-center">
                <a className="btn btn-primary btn-sm" href={handoff.vscodeUrl}>Open VS Code</a>
                <button type="button" className="btn btn-outline-secondary btn-sm" onClick={copy}>{copied ? 'Copied' : 'Copy code'}</button>
              </div>
              <p className="text-muted small mt-3 mb-0">Only type this code into your own VS Code. Colaberry never asks you to share it.</p>
            </>
          )}
        </div>
      </div>
    </div>
  );
};

export default SynapseConnectPage;
