import React, { useEffect, useState } from 'react';
import { getRecap, recapError, saveRecap } from '../../../services/weeklyLiveRecapApi';
import { isEventbriteLink } from './nextEventLink';

/**
 * Next event link (WL9.3). The Eventbrite link for the class after this one, set before air so the
 * recap email the morning after needs no extra input. It is stored on the recap, not on the deck, so a
 * deck rebuild never loses it. Saving a changed link voids an earlier recap test copy (the server
 * does that), which is right: the test must show the link that will go out.
 */
export default function NextEventLinkCard({ sessionId }: { sessionId: string }): React.ReactElement {
  const [stored, setStored] = useState<string | null>(null);
  const [value, setValue] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    let cancelled = false;
    getRecap(sessionId)
      .then((r) => { if (!cancelled) { setStored(r.nextEventUrl || ''); setValue(r.nextEventUrl || ''); } })
      .catch((e) => { if (!cancelled) { setStored(''); setError(recapError(e).message); } });
    return () => { cancelled = true; };
  }, [sessionId]);

  const save = async () => {
    const link = value.trim();
    setSaved(false);
    if (link && !isEventbriteLink(link)) { setError('The next event link must be an https link on eventbrite.com.'); return; }
    setBusy(true); setError(null);
    try {
      await saveRecap(sessionId, { nextEventUrl: link });
      setStored(link); setSaved(true);
    } catch (e) { setError(recapError(e).message); } finally { setBusy(false); }
  };

  const changed = stored !== null && value.trim() !== stored;
  return (
    <section className="cls-card" data-tour="next-event" data-testid="next-event-card">
      <h2 className="cls-card-title">Next event link</h2>
      <div className="cls-field">
        <label className="cls-label" htmlFor="cls-next-event">Eventbrite link for the class after this one</label>
        <input
          id="cls-next-event" className="cls-input" type="url" inputMode="url" placeholder="https://www.eventbrite.com/e/..."
          value={value} disabled={stored === null || busy} onChange={(e) => { setValue(e.target.value); setSaved(false); }}
          data-testid="next-event-input"
        />
      </div>
      <p className="cls-sub">The recap email the morning after class invites everyone to this event. Set it before air and the recap needs nothing extra.</p>
      {stored === '' && !error && <p className="cls-note cls-note-warn" data-testid="next-event-missing">No link yet. The recap cannot be sent without one.</p>}
      {error && <p className="cls-note cls-note-error" role="alert" data-testid="next-event-error">{error}</p>}
      {saved && <p className="cls-note" role="status" data-testid="next-event-saved">Saved. The recap will use this link.</p>}
      <button type="button" className="cls-btn" disabled={!changed || busy} onClick={save} data-testid="next-event-save">
        {busy ? 'Saving' : 'Save link'}
      </button>
    </section>
  );
}
