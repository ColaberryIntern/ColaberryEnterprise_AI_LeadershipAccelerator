import React, { useCallback, useEffect, useRef, useState } from 'react';
import { approveBrief, getBrief, getDeck, startBrief, startDeck, type BriefView, type DeckStatus } from '../../../../services/weeklyLiveWorkspaceApi';
import { planFailure } from '../../../../services/weeklyLivePlanApi';
import DeckEditor from './DeckEditor';
import { pathLabel } from './deckEditorFields';

/**
 * The deck (WL4.2) and Jackie's brief (WL4.4) for a class Studio planned. Writing either is a background
 * job, so the card polls while it writes. Approving the brief sends one Basecamp to-do to Jackie; it asks
 * first, because that leaves the building.
 * WL9.6: Edit the plan opens the editor; a new plan over reviewed edits asks first (409 has_edits), and the
 * edits the new plan had no matching slide for are listed.
 */
const POLL_MS = 4000;
interface Props { planId: string; deckSaved: boolean; onChanged: () => void }

function Problems({ items }: { items: string[] }) {
  return items.length ? <ul className="clw-problems">{items.slice(0, 6).map((p, i) => <li key={i}>{p}</li>)}</ul> : null;
}

export default function PrepCards({ planId, deckSaved, onChanged }: Props): React.ReactElement {
  const [deck, setDeck] = useState<DeckStatus | null>(null);
  const [brief, setBrief] = useState<BriefView | null>(null);
  const [error, setError] = useState<{ at: 'deck' | 'brief'; message: string } | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState(false);
  const [replaceAsk, setReplaceAsk] = useState<string | null>(null);
  const timer = useRef<number | undefined>(undefined);

  const load = useCallback(async () => {
    try {
      const [d, b] = await Promise.all([getDeck(planId), getBrief(planId)]);
      setDeck(d); setBrief(b);
      if (d.status === 'writing' || b.status === 'writing') timer.current = window.setTimeout(() => { void load(); }, POLL_MS);
      else onChanged();
    } catch (e) { setError({ at: 'brief', message: planFailure(e).message }); }
  }, [planId, onChanged]);
  useEffect(() => { void load(); return () => window.clearTimeout(timer.current); }, [load]);

  const run = async (fn: () => Promise<unknown>, at: 'deck' | 'brief' = 'brief') => {
    setBusy(true); setError(null);
    try { await fn(); window.clearTimeout(timer.current); await load(); } catch (e) {
      const f = planFailure(e);
      if (f.code === 'has_edits') setReplaceAsk(f.message); else setError({ at, message: f.message });
    }
    setBusy(false);
  };
  const newPlan = (confirmEdits: boolean) => { setReplaceAsk(null); setEditing(false); void run(() => startDeck(planId, true, confirmEdits), 'deck'); };

  const deckLabel = !deck || deck.status === 'none' ? 'Build the deck' : deck.status === 'failed' ? 'Write it again' : 'Rebuild from the plan';
  return (
    <>
      <section className="cls-card" aria-labelledby="ws-deck-h" data-testid="ws-deck">
        <h2 className="cls-card-title" id="ws-deck-h">Deck</h2>
        <p className="cls-sub">
          {deck?.status === 'writing' ? 'Writing the session plan and slides. This takes about two minutes.'
            : deck?.status === 'ready' ? `${deck.slides} slides${deck.saved ? ', saved for Present.' : '.'}`
              : deck?.status === 'failed' ? (deck.error || 'The last write failed.') : deckSaved ? 'A deck is saved.' : 'No deck yet.'}
        </p>
        {deck?.status === 'failed' && <Problems items={deck.problems} />}
        {deck && deck.locked > 0 && <p className="cls-sub" data-testid="ws-deck-kept">{deck.locked} reviewed {deck.locked === 1 ? 'edit is' : 'edits are'} kept on a new plan.</p>}
        {deck && deck.notPlaced.length > 0 && <p className="cls-note" role="status">The new plan had no matching slide for: {deck.notPlaced.map(pathLabel).join(', ')}. Check those slides in Edit the plan.</p>}
        <div className="clw-actions" style={{ marginTop: 10 }}>
          <button type="button" className="cls-btn cls-btn-primary" disabled={busy || deck?.status === 'writing'} onClick={() => run(() => startDeck(planId, false), 'deck')}>{deckLabel}</button>
          {deck?.status === 'ready' && <button type="button" className="cls-btn" disabled={busy} aria-expanded={editing} onClick={() => setEditing((v) => !v)}>{editing ? 'Close the editor' : 'Edit the plan'}</button>}
          {deck?.status === 'ready' && !replaceAsk && <button type="button" className="cls-btn" disabled={busy} onClick={() => newPlan(false)}>Write a new plan</button>}
        </div>
        {replaceAsk && (
          <div className="clw-actions" style={{ marginTop: 10 }} data-testid="ws-deck-confirm">
            <span className="cls-sub">{replaceAsk}</span>
            <button type="button" className="cls-btn cls-btn-primary" disabled={busy} onClick={() => newPlan(true)}>Write it, keep my edits</button>
            <button type="button" className="cls-btn" onClick={() => setReplaceAsk(null)}>Cancel</button>
          </div>
        )}
        {editing && deck?.status === 'ready' && <DeckEditor planId={planId} onSaved={() => { void load(); }} />}
        {error?.at === 'deck' && <p className="cls-note cls-note-error" role="alert">{error.message}</p>}
      </section>

      <section className="cls-card" aria-labelledby="ws-brief-h" data-testid="ws-brief">
        <h2 className="cls-card-title" id="ws-brief-h">Jackie's event brief</h2>
        {brief?.todoUrl ? (
          <p className="cls-sub">Sent to Jackie. <a className="cls-link" href={brief.todoUrl} target="_blank" rel="noopener noreferrer">Open the to-do in Basecamp</a></p>
        ) : (
          <>
            <p className="cls-sub">
              {brief?.status === 'writing' ? 'Writing the brief.' : brief?.status === 'ready' ? 'Read it below, then approve to send it to Jackie in Basecamp.'
                : brief?.status === 'failed' ? (brief.error || 'The last write failed.') : 'Event page copy, four thumbnail ideas and a week of posts for Jackie.'}
            </p>
            {brief?.status === 'failed' && <Problems items={brief.problems} />}
            {brief?.sendError && <p className="cls-note cls-note-error">{brief.sendError}</p>}
            {brief?.html && <iframe className="clw-brief" title="Jackie's event brief" sandbox="" srcDoc={brief.html} />}
            <div className="clw-actions" style={{ marginTop: 10 }}>
              {brief?.status !== 'ready' && <button type="button" className="cls-btn cls-btn-primary" disabled={busy || brief?.status === 'writing'} onClick={() => run(() => startBrief(planId, brief?.status === 'failed'))}>Write the brief</button>}
              {brief?.status === 'ready' && !confirming && <button type="button" className="cls-btn cls-btn-primary" disabled={busy || brief.sending} onClick={() => setConfirming(true)}>Approve and send to Jackie</button>}
              {brief?.status === 'ready' && confirming && (
                <>
                  <span className="cls-sub">This creates a to-do for Jackie in Basecamp.</span>
                  <button type="button" className="cls-btn cls-btn-primary" disabled={busy} onClick={() => { setConfirming(false); void run(() => approveBrief(planId)); }}>Send it</button>
                  <button type="button" className="cls-btn" onClick={() => setConfirming(false)}>Cancel</button>
                </>
              )}
              {brief?.status === 'ready' && !confirming && <button type="button" className="cls-btn" disabled={busy} onClick={() => run(() => startBrief(planId, true))}>Write it again</button>}
            </div>
          </>
        )}
        {error?.at === 'brief' && <p className="cls-note cls-note-error" role="alert">{error.message}</p>}
      </section>
    </>
  );
}
