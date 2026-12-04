import React, { useState } from 'react';
import api from '../../../utils/api';

/**
 * EI2.1 (Ali, 2026-12-04): "a button to be able to see the potential client's screen similar to how I see student's
 * screen. That way it's easier for me to troubleshoot both sides from one place."
 *
 * Opens the client's own Enterprise site in a new tab exactly as their contact sees it, through the same read-only
 * "View as" token as a student's screen: the server refuses every write, the page carries a READ ONLY banner, and
 * the admin tab stays signed in. The link is asked for on the click (never stored) and opened at once.
 * The tab is opened before the request so a pop-up blocker treats it as part of the click.
 */
export default function SeeClientScreenButton({ clientId }: { clientId: string }): React.ReactElement {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const open = async (): Promise<void> => {
    setBusy(true);
    setError('');
    const tab = window.open('about:blank', '_blank');
    try {
      const r = await api.post(`/api/admin/enterprise-clients/${clientId}/view-as`);
      const url = r.data?.url;
      if (typeof url !== 'string' || !/^https?:\/\//.test(url)) throw new Error('no link');
      if (tab) { tab.opener = null; tab.location.href = url; } else window.open(url, '_blank', 'noopener,noreferrer');
    } catch (e) {
      if (tab) tab.close();
      const msg = (e as { response?: { data?: { error?: unknown } } })?.response?.data?.error;
      setError(typeof msg === 'string' && msg ? msg : 'Could not open their screen. Try again.');
    } finally {
      setBusy(false);
    }
  };
  return (
    <span className="d-inline-flex flex-wrap align-items-center gap-2">
      <button type="button" className="btn btn-outline-primary btn-sm" onClick={open} disabled={busy} data-testid="see-client-screen">
        {busy ? 'Opening…' : 'See their screen'}
      </button>
      {error ? <span className="text-danger small" role="alert" data-testid="see-client-screen-error">{error}</span> : null}
    </span>
  );
}
