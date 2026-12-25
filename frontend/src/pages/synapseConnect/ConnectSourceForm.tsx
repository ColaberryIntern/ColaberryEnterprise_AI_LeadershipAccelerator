import React, { useState } from 'react';
import { createSource, messageOf, startWalk, type ConnectSource, type SourceKind } from '../../services/connectCardAdminApi';

/** "New lead source" and "Start a walk" (SC1.3): one short screen each, sized for a phone held in one hand. */
interface Props {
  mode: 'source' | 'walk';
  onDone: (source: ConnectSource) => void;
  onCancel: () => void;
}

const KINDS: Array<[SourceKind, string]> = [['event', 'Event'], ['meeting', 'Meeting'], ['walk', 'Walk'], ['standing', 'Always on']];

export default function ConnectSourceForm({ mode, onDone, onCancel }: Props): React.ReactElement {
  const [name, setName] = useState('');
  const [kind, setKind] = useState<SourceKind>('event');
  const [city, setCity] = useState('');
  const [date, setDate] = useState('');
  const [area, setArea] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const submit = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const res = mode === 'walk'
        ? await startWalk(area.trim())
        : await createSource({ name: name.trim(), kind, ...(city.trim() ? { city: city.trim() } : {}), ...(date ? { starts_on: date } : {}) });
      onDone(res.source);
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setBusy(false);
    }
  };

  const ready = mode === 'walk' ? area.trim().length > 0 : name.trim().length > 0;
  return (
    <form className="sc-panel" onSubmit={submit} aria-label={mode === 'walk' ? 'Start a walk' : 'New lead source'}>
      <h2>{mode === 'walk' ? 'Start a walk' : 'New lead source'}</h2>
      {mode === 'walk' ? (
        <label className="sc-field">Where are you walking?
          <input value={area} onChange={(e) => setArea(e.target.value)} placeholder="Deep Ellum" maxLength={120} autoFocus name="area" />
        </label>
      ) : (
        <>
          <label className="sc-field">Name
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder="DFW Business Leadership Summit" maxLength={200} autoFocus name="name" />
          </label>
          <div className="sc-row">
            <label className="sc-field">Kind
              <select value={kind} onChange={(e) => setKind(e.target.value as SourceKind)} name="kind">
                {KINDS.map(([k, label]) => <option key={k} value={k}>{label}</option>)}
              </select>
            </label>
            <label className="sc-field">Date
              <input type="date" value={date} onChange={(e) => setDate(e.target.value)} name="starts_on" />
            </label>
          </div>
          <label className="sc-field">City
            <input value={city} onChange={(e) => setCity(e.target.value)} placeholder="Dallas" maxLength={120} name="city" />
          </label>
        </>
      )}
      {error && <p className="sc-error" role="alert">{error}</p>}
      <div className="sc-row">
        <button type="button" className="sc-ghost" onClick={onCancel}>Cancel</button>
        <button type="submit" className="sc-primary" disabled={!ready || busy}>{mode === 'walk' ? 'Start walk' : 'Create and use it'}</button>
      </div>
    </form>
  );
}
