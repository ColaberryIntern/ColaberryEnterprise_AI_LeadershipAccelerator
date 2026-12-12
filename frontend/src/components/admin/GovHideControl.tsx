import React, { useCallback, useEffect, useState } from 'react';
import { fetchGovVisibility, setGovVisibility, errorMessage } from '../../services/adminGovContractsApi';

/**
 * GovHideControl - one button on the admin management panel that hides a gov contract from the management side
 * (the sidebar Contracts list, Campus HQ and the pipeline board), or shows it again. Hiding asks for confirmation
 * first; nothing is deleted, and this page still opens by its link so it can be shown again from here.
 */
type Vis = { k: 'loading' } | { k: 'ready'; hidden: boolean } | { k: 'unavailable' };

const GovHideControl: React.FC<{ projectId: string }> = ({ projectId }) => {
  const [vis, setVis] = useState<Vis>({ k: 'loading' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    // Started inside a promise chain so a call that throws or returns no promise (e.g. an automocked API in a host
    // page's test) lands in .catch as "unavailable" instead of crashing the panel it sits in.
    Promise.resolve()
      .then(() => fetchGovVisibility(projectId))
      .then((r) => { if (live) setVis(typeof r?.hidden === 'boolean' ? { k: 'ready', hidden: r.hidden } : { k: 'unavailable' }); })
      .catch(() => { if (live) setVis({ k: 'unavailable' }); });
    return () => { live = false; };
  }, [projectId]);

  const change = useCallback(async (hidden: boolean) => {
    if (hidden && !window.confirm('Hide this contract from the management side? It leaves the sidebar and the pipeline. Nothing is deleted, and you can show it again from this page.')) return;
    setBusy(true); setError(null);
    try {
      const r = await setGovVisibility(projectId, hidden);
      setVis({ k: 'ready', hidden: r.hidden });
    } catch (e) {
      const status = (e as { response?: { status?: number } })?.response?.status;
      setError(status === 403 ? 'Only a full administrator can hide a contract.' : errorMessage(e, 'Could not change this contract.'));
    } finally { setBusy(false); }
  }, [projectId]);

  if (vis.k !== 'ready') return null;

  return (
    <div className="d-flex align-items-center gap-2 ms-auto" data-testid="gov-hide-control">
      {vis.hidden && (
        <span className="badge bg-secondary-subtle text-secondary-emphasis" data-testid="gov-hidden-badge">
          <i className="ri-eye-off-line me-1" aria-hidden="true" />Hidden from management
        </span>
      )}
      <button
        type="button"
        className={`btn btn-sm ${vis.hidden ? 'btn-outline-primary' : 'btn-outline-danger'}`}
        onClick={() => change(!vis.hidden)}
        disabled={busy}
      >
        {busy ? 'Saving…' : vis.hidden ? 'Show in management again' : 'Hide from management'}
      </button>
      {error && <span className="text-danger small" role="alert">{error}</span>}
    </div>
  );
};

export default GovHideControl;
