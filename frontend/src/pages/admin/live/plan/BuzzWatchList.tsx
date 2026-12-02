import React, { useCallback, useEffect, useState } from 'react';
import { addBuzzWatch, listBuzzWatches, removeBuzzWatch, type BuzzWatch, type ShortSlot, type WatchList } from '../../../../services/weeklyLiveBuzzWatchApi';

/**
 * Buzz watch (WL9.2): after a check, "Watch until it posts" re-runs it every night at 2 AM Central until
 * the Short's post date, and Ali gets one email if a pass turns into a fail. The list shows each watch
 * with its latest verdict.
 */
const SLOTS: ShortSlot[] = ['A', 'B', 'C', 'D'];
const errorOf = (e: unknown, fallback: string) => (e as { response?: { data?: { error?: string } } })?.response?.data?.error || fallback;
const verdict = (w: BuzzWatch) => (w.last_pass === null ? 'Not checked yet' : `${w.last_pass ? 'Passing' : 'Not passing'} as of ${w.last_checked_on}`);

export default function BuzzWatchList({ check }: { check: { topic: string; names: string[]; likeOursQueries: string[] } | null }): React.ReactElement {
  const [list, setList] = useState<WatchList | null>(null);
  const [slot, setSlot] = useState<ShortSlot>('B');
  const [postOn, setPostOn] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const r = await listBuzzWatches();
      // A reply without a watch list is treated as a failed load, never rendered half-made.
      if (r && Array.isArray(r.watches)) setList(r); else setError('The watch list could not load.');
    } catch (e) { setError(errorOf(e, 'The watch list could not load.')); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const watch = async () => {
    if (!check) return;
    setBusy(true); setError(null);
    try { await addBuzzWatch({ slot, postOn, ...check }); await load(); } catch (e) { setError(errorOf(e, 'The watch could not be saved.')); } finally { setBusy(false); }
  };
  const remove = async (id: string) => {
    setBusy(true); setError(null);
    try { await removeBuzzWatch(id); await load(); } catch (e) { setError(errorOf(e, 'The watch could not be removed.')); } finally { setBusy(false); }
  };

  return (
    <div className="clp-watch" data-testid="watch-panel">
      <h3 className="clp-buzz-h">Watch until it posts</h3>
      <p className="cls-hint">Re-runs this check every night at 2 AM Central until the post date. If it stops passing, Ali gets one email.</p>
      {list && !list.enabled && <p className="cls-note cls-note-warn" data-testid="watch-off">The nightly run is switched off, so watches are saved but not checked yet.</p>}
      {check && (
        <div className="clp-watch-add">
          <div className="cls-field">
            <label className="cls-label" htmlFor="watch-slot">Short</label>
            <select id="watch-slot" className="cls-input" value={slot} onChange={(e) => setSlot(e.target.value as ShortSlot)} data-testid="watch-slot">
              {SLOTS.map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
          </div>
          <div className="cls-field">
            <label className="cls-label" htmlFor="watch-post-on">Post date</label>
            <input id="watch-post-on" type="date" className="cls-input" value={postOn} onChange={(e) => setPostOn(e.target.value)} data-testid="watch-post-on" />
          </div>
          <button type="button" className="cls-btn" disabled={busy || !postOn} onClick={watch} data-testid="watch-add">Watch "{check.topic}"</button>
        </div>
      )}
      {error && <p className="cls-note cls-note-error" role="alert" data-testid="watch-error">{error}</p>}
      {list && list.watches.length > 0 && (
        <ul className="clp-list" data-testid="watch-list">
          {list.watches.map((w) => (
            <li key={w.id} className={`clp-watch-item ${w.last_pass === false ? 'is-fail' : w.last_pass ? 'is-pass' : ''}`}>
              <strong>Short {w.slot}: {w.topic}</strong> <span className="cls-hint">posts {w.post_on}. {verdict(w)}.</span>
              <button type="button" className="cls-btn cls-btn-ghost" disabled={busy} onClick={() => remove(w.id)} aria-label={`Stop watching Short ${w.slot}, ${w.topic}`}>Stop</button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
