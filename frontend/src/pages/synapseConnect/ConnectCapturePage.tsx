import React, { useCallback, useEffect, useState } from 'react';
import { activateSource, fetchSources, statusOf, type ConnectSource } from '../../services/connectCardAdminApi';
import { fetchToday, type Today } from '../../services/connectCaptureApi';
import ConnectCaptureFlow, { type CaptureMode } from './ConnectCaptureFlow';
import ConnectQrOverlay from './ConnectQrOverlay';
import ConnectSourceForm from './ConnectSourceForm';
import './connect.css';

/**
 * /ali/connect, Ali's private side of Synapse Connect (SC1.3). Release 1 holds the active lead source, New lead source,
 * Start a walk and Show my QR. Release 3 (SC5.5) adds the capture tiles (Scan business card, Record meeting notes, Add
 * contact) and today's counts for the active source; the counts are optional, so the page works without them.
 * States come from the first API call:
 * 401 sign in, 403 private, 404 not found (the flag is off, so the page does not render), anything else retry.
 */
type Load = 'loading' | 'ready' | 'signin' | 'private' | 'notfound' | 'error';
type Panel = 'none' | 'source' | 'walk';

const MANIFEST_ID = 'sc-connect-manifest';

/** A web app manifest scoped to /ali/connect, added while this page is open (so "Add to Home Screen" opens here). */
function useConnectManifest(): void {
  useEffect(() => {
    if (document.getElementById(MANIFEST_ID)) return undefined;
    const link = document.createElement('link');
    link.id = MANIFEST_ID;
    link.rel = 'manifest';
    link.href = '/ali-connect.webmanifest';
    document.head.appendChild(link);
    return () => { link.remove(); };
  }, []);
}

export default function ConnectCapturePage(): React.ReactElement {
  useConnectManifest();
  const [load, setLoad] = useState<Load>('loading');
  const [current, setCurrent] = useState<ConnectSource | null>(null);
  const [sources, setSources] = useState<ConnectSource[]>([]);
  const [panel, setPanel] = useState<Panel>('none');
  const [qrFor, setQrFor] = useState<ConnectSource | null>(null);
  const [notice, setNotice] = useState('');
  const [capture, setCapture] = useState<CaptureMode | null>(null);
  const [today, setToday] = useState<Today | null>(null);
  const loadToday = useCallback(async () => { setToday(await fetchToday().catch(() => null)); }, []);

  const refresh = useCallback(async () => {
    try {
      const data = await fetchSources();
      setCurrent(data.current);
      setSources(data.sources);
      setLoad('ready');
      void loadToday();
    } catch (err) {
      const s = statusOf(err);
      setLoad(s === 401 ? 'signin' : s === 403 ? 'private' : s === 404 ? 'notfound' : 'error');
    }
  }, [loadToday]);

  useEffect(() => { void refresh(); }, [refresh]);

  const use = async (source: ConnectSource): Promise<void> => {
    setNotice('');
    try {
      await activateSource(source.id);
      await refresh();
    } catch {
      setNotice('That source could not be made active. Try again.');
    }
  };

  const created = async (source: ConnectSource): Promise<void> => {
    setPanel('none');
    await use(source);
  };

  if (load === 'loading') return <div className="sc-page"><p className="sc-state">Loading…</p></div>;
  if (load === 'notfound') return <div className="sc-page"><div className="sc-state"><h1 className="sc-h1">Page not found</h1><p><a href="/">Go to the home page</a></p></div></div>;
  if (load === 'signin') return <div className="sc-page"><div className="sc-state"><h1 className="sc-h1">Sign in first</h1><p><a href="/admin/login">Sign in</a>, then open /ali/connect again.</p></div></div>;
  if (load === 'private') return <div className="sc-page"><div className="sc-state"><h1 className="sc-h1">This page is private</h1><p>Synapse Connect is open to its operator only.</p></div></div>;
  if (load === 'error' || !current) return <div className="sc-page"><div className="sc-state"><h1 className="sc-h1">Could not load</h1><button type="button" className="sc-primary" onClick={() => { setLoad('loading'); void refresh(); }}>Try again</button></div></div>;

  return (
    <div className="sc-page">
      <header className="sc-bar">
        <img src="/colaberry-logo-transparent.png" alt="Colaberry" />
        <span className="sc-private"><i aria-hidden="true" />Synapse Connect, private</span>
      </header>
      <main className="sc-main">
        <h1 className="sc-h1">Who did you meet?</h1>
        <div className="sc-active" aria-label="Active lead source">
          <i className="ri-map-pin-line" aria-hidden="true" />
          <div><b>{current.name}</b><small>{current.is_default ? 'Default source. Start an event or a walk to track it separately.' : current.kind === 'event' ? 'Conference mode on' : 'Active now'}</small></div>
        </div>
        {notice && <p className="sc-error" role="alert">{notice}</p>}
        {capture ? (
          <ConnectCaptureFlow mode={capture} onClose={(changed) => { setCapture(null); if (changed) void loadToday(); }} />
        ) : panel !== 'none' ? (
          <ConnectSourceForm mode={panel} onDone={(s) => { void created(s); }} onCancel={() => setPanel('none')} />
        ) : (
          <div className="sc-tiles">
            <button type="button" className="sc-tile sc-main-action" onClick={() => setCapture('card')}><i className="ri-camera-line" aria-hidden="true" /><b>Scan business card</b><small>Extract contact details</small></button>
            <button type="button" className="sc-tile" onClick={() => setCapture('voice')}><i className="ri-mic-line" aria-hidden="true" /><b>Record meeting notes</b><small>Remember the conversation</small></button>
            <button type="button" className="sc-tile" onClick={() => setCapture('manual')}><i className="ri-user-add-line" aria-hidden="true" /><b>Add contact</b><small>Enter details by hand</small></button>
            <button type="button" className="sc-tile" onClick={() => setQrFor(current)}><i className="ri-qr-code-line" aria-hidden="true" /><b>Show my QR code</b><small>Share my experience</small></button>
            <button type="button" className="sc-tile" onClick={() => setPanel('source')}><i className="ri-calendar-event-line" aria-hidden="true" /><b>New lead source</b><small>An event or a meeting</small></button>
            <button type="button" className="sc-tile" onClick={() => setPanel('walk')}><i className="ri-walk-line" aria-hidden="true" /><b>Start a walk</b><small>Named for today</small></button>
          </div>
        )}
        {today && !capture && (
          <section className="sc-panel" aria-label="Today's connections">
            <h2>Today's connections</h2>
            <div className="sc-kpis">
              <div><b>{today.connections}</b><small>connections</small></div>
              <div><b>{today.sent}</b><small>experiences sent</small></div>
              <div><b>{today.interested}</b><small>interested</small></div>
            </div>
          </section>
        )}
        <section className="sc-panel" aria-label="Your lead sources">
          <h2>Your lead sources</h2>
          <ul className="sc-list">
            {sources.map((s) => (
              <li key={s.id}>
                <span>{s.name}<small>{s.code}</small></span>
                {s.id === current.id ? <span className="sc-tag">In use</span>
                  : !s.is_default && <button type="button" className="sc-ghost" onClick={() => { void use(s); }}>Use</button>}
              </li>
            ))}
          </ul>
        </section>
      </main>
      {qrFor && <ConnectQrOverlay source={qrFor} onClose={() => setQrFor(null)} />}
    </div>
  );
}
