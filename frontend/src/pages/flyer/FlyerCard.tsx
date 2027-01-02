import React, { useState } from 'react';
import { errorOf, postDrop, postSkip, type DropReply, type PlaceType, type TaskerCard } from '../../services/flyerJobApi';
import { accuracyLabel, flyerLabel, locationError, missingForSave, type Fix } from './flyerView';

/**
 * One card on the tasker page (FJ1): "I'm here" (GPS, high accuracy), a live photo, the place type, Save; or
 * "Refused / skip" with an optional reason. The server decides whether the drop counts; this only collects evidence.
 */
interface Props {
  token: string;
  card: TaskerCard;
  index: number;
  placeTypes: PlaceType[];
  onReply: (reply: DropReply) => void;
}

const GEO_OPTIONS: PositionOptions = { enableHighAccuracy: true, timeout: 20000, maximumAge: 0 };

export default function FlyerCard({ token, card, index, placeTypes, onReply }: Props): React.ReactElement {
  const [open, setOpen] = useState(false);
  const [fix, setFix] = useState<Fix | null>(null);
  const [locating, setLocating] = useState(false);
  const [photo, setPhoto] = useState<File | null>(null);
  // Counts refused drops. As the photo box's key it empties the box, so choosing the same photo again is noticed.
  const [tries, setTries] = useState(0);
  const [placeType, setPlaceType] = useState('');
  const [skipping, setSkipping] = useState(false);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const done = card.state !== 'open';
  const label = placeTypes.find((p) => p.key === card.place_type)?.label;

  const locate = () => {
    setError(null);
    if (!navigator.geolocation) { setError('This browser cannot share a location.'); return; }
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => { setLocating(false); setFix({ lat: pos.coords.latitude, lng: pos.coords.longitude, accuracy_m: pos.coords.accuracy ?? null }); },
      (err) => { setLocating(false); setError(locationError(err?.code)); },
      GEO_OPTIONS,
    );
  };

  const send = async (call: () => Promise<DropReply>) => {
    setBusy(true);
    setError(null);
    try {
      const reply = await call();
      onReply(reply);
      if (reply.drop.outcome === 'rejected') { setFix(null); setPhoto(null); setTries((n) => n + 1); } else setOpen(false);
    } catch (err) {
      setError(errorOf(err) ?? 'That did not save. Check your signal and tap Save again.');
    } finally {
      setBusy(false);
    }
  };

  const missing = missingForSave(fix, photo, placeType);
  const save = () => { if (fix && photo && !missing) void send(() => postDrop(token, card.card_id, { ...fix, place_type: placeType, photo })); };
  const skip = () => send(() => postSkip(token, card.card_id, reason.trim()));

  return (
    <li className={`fj-card fj-${card.state}`}>
      <button type="button" className="fj-card-head" aria-expanded={open} disabled={done} onClick={() => setOpen(!open)}>
        <span className="fj-num">{index + 1}</span>
        {card.stop
          ? <span className="fj-name">{card.stop.name}{card.stop.address !== card.stop.name && <small>{card.stop.address}</small>}<small>Flyer {flyerLabel(card)}</small></span>
          : <span className="fj-name">{card.source_name}<small>Code {card.code}</small></span>}
        <span className="fj-badge">{card.state === 'verified' ? `Placed${label ? `: ${label}` : ''}` : card.state === 'skipped' ? 'Skipped' : 'To do'}</span>
      </button>
      {!done && card.last_reject && !open && <p className="fj-reject" role="status">{card.last_reject}</p>}
      {open && !done && (
        <div className="fj-body">
          {card.last_reject && <p className="fj-reject" role="status">{card.last_reject}</p>}
          {card.stop && <a className="fj-btn fj-go" href={card.stop.directions_url} target="_blank" rel="noopener noreferrer">Take me there</a>}
          {card.stop && <p className="fj-hint">If this place says no, post the flyer somewhere nearby and save it there, or tap Refused / skip.</p>}
          <button type="button" className="fj-btn" onClick={locate} disabled={locating || busy}>
            {locating ? 'Finding you...' : fix ? 'Location saved. Tap to update' : "I'm here"}
          </button>
          {fix && <p className="fj-hint">Location {accuracyLabel(fix.accuracy_m)}</p>}
          <label className="fj-field">
            <span>Photo of the posted flyer</span>
            <input key={tries} type="file" accept="image/*" capture="environment" disabled={busy}
              onChange={(e) => setPhoto(e.target.files?.[0] ?? null)} />
          </label>
          <label className="fj-field">
            <span>Type of place</span>
            <select value={placeType} onChange={(e) => setPlaceType(e.target.value)} disabled={busy}>
              <option value="">Choose one</option>
              {placeTypes.map((p) => <option key={p.key} value={p.key}>{p.label}</option>)}
            </select>
          </label>
          {missing && <p className="fj-hint">{missing}</p>}
          <button type="button" className="fj-btn fj-primary" onClick={save} disabled={Boolean(missing) || busy}>{busy && !skipping ? 'Saving...' : 'Save'}</button>
          {!skipping ? (
            <button type="button" className="fj-link" onClick={() => setSkipping(true)} disabled={busy}>Refused / skip</button>
          ) : (
            <div className="fj-skip">
              <label className="fj-field">
                <span>Reason (optional)</span>
                <input type="text" maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="For example: no board, manager said no" />
              </label>
              <button type="button" className="fj-btn" onClick={() => void skip()} disabled={busy}>Confirm skip</button>
              <button type="button" className="fj-link" onClick={() => setSkipping(false)} disabled={busy}>Cancel</button>
            </div>
          )}
          {error && <p className="fj-error" role="alert">{error}</p>}
        </div>
      )}
    </li>
  );
}
