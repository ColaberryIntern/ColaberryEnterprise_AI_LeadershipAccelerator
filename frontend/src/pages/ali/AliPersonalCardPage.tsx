import React, { useCallback, useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import AiBlueprint from '../../components/ali/AiBlueprint';
import EnterpriseLockup from '../../components/publicV2/EnterpriseLockup';
import RecipientCardView from '../../components/ali/RecipientCardView';
import { statusOf } from '../../services/aliCardApi';
import { fetchPersonalCard, isCardToken, setSharing, type PersonalCard } from '../../services/aliPersonalCardApi';
import AliCardPage from './AliCardPage';
import './aliCard.css';

/**
 * /ali/p/:token, the card Ali prepared for one contact after meeting them (SC6.5, kit PZ-3). Their greeting, where they
 * met, their company, up to three AI opportunities (each opens the same blueprint as the live card, with their company
 * in the breadcrumb), more ways to work together, and the disclosure with its switch (kit M0 C7): on by default, off
 * keeps only "opened". The disclosure names Ali, never a pronoun.
 *
 * An unknown, lapsed or malformed token shows the standard /ali card and says nothing about why; a malformed one never
 * reaches the server. Any other failure offers Try again. nginx and the API both mark this page noindex.
 */
export const DISCLOSURE = "Ali can see which ideas you open, so Ali's follow-up is useful to you.";
export const SWITCH_LABEL = 'Let Ali see which ideas I open';
export const SWITCH_FAILED = 'That did not save. Your choice did not change; try again.';
type State = { kind: 'loading' } | { kind: 'ready'; p: PersonalCard } | { kind: 'gone' } | { kind: 'error' };

export default function AliPersonalCardPage(): React.ReactElement {
  const { token } = useParams();
  const navigate = useNavigate();
  const [state, setState] = useState<State>(isCardToken(token) ? { kind: 'loading' } : { kind: 'gone' });
  const [open, setOpen] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [switchError, setSwitchError] = useState(false);

  const load = useCallback(async (t: string) => {
    try { setState({ kind: 'ready', p: await fetchPersonalCard(t) }); } catch (err) { setState(statusOf(err) === 404 ? { kind: 'gone' } : { kind: 'error' }); }
  }, []);
  useEffect(() => { if (isCardToken(token)) void load(token); else setState({ kind: 'gone' }); }, [token, load]);

  const toggle = async (next: boolean): Promise<void> => {
    if (state.kind !== 'ready' || !isCardToken(token)) return;
    setSaving(true); setSwitchError(false);
    try {
      const share = await setSharing(token, next);
      setState({ kind: 'ready', p: { ...state.p, share } });
    } catch (err) {
      if (statusOf(err) === 404) setState({ kind: 'gone' }); else setSwitchError(true);
    } finally { setSaving(false); }
  };

  if (state.kind === 'gone') return <AliCardPage />;
  if (state.kind === 'loading') return <div className="ali-card"><p className="ac-state">Loading…</p></div>;
  if (state.kind === 'error') {
    return (
      <div className="ali-card"><div className="ac-state">
        <h1 className="ac-h">Your card did not load</h1>
        <button type="button" className="ac-primary" onClick={() => { if (isCardToken(token)) { setState({ kind: 'loading' }); void load(token); } }}>Try again</button>
      </div></div>
    );
  }

  const { p } = state;
  const bp = open ? p.blueprints.find((b) => b.key === open) ?? null : null;
  const header = <header className="ac-bar"><EnterpriseLockup tone="dark" /></header>;
  if (bp) {
    return (
      <div className="ali-card">
        {header}
        <AiBlueprint key={bp.key} opportunity={bp} crumb={`${p.card.company ?? p.card.industryName ?? 'Your business'} / ${bp.title}`}
          onBuild={() => navigate('/ali')} onOthers={() => { setOpen(null); window.scrollTo(0, 0); }} />
      </div>
    );
  }
  const withBlueprint = { ...p.card, opportunities: p.card.opportunities.filter((o) => p.blueprints.some((b) => b.key === o.key)) };
  return (
    <div className="ali-card">
      {header}
      <main className="ac-main ac-personal">
        <RecipientCardView card={withBlueprint} onOpen={(key) => { setOpen(key); window.scrollTo(0, 0); }} />
        <section className="ac-disclose" aria-label="What Ali can see">
          <p>{DISCLOSURE}</p>
          <label className="ac-switch">
            <input type="checkbox" role="switch" checked={p.share} disabled={saving} aria-checked={p.share}
              onChange={(e) => { void toggle(e.target.checked); }} />
            <span>{SWITCH_LABEL}</span>
            <b>{p.share ? 'On' : 'Off'}</b>
          </label>
          {!p.share && <p className="ac-fine">Off: Ali sees only that you opened this card.</p>}
          {switchError && <p className="ac-error" role="alert">{SWITCH_FAILED}</p>}
        </section>
      </main>
    </div>
  );
}
