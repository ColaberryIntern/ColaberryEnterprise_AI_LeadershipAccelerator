import React, { useCallback, useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import AiBlueprint from '../../components/ali/AiBlueprint';
import EnterpriseLockup from '../../components/publicV2/EnterpriseLockup';
import { fetchSavedBlueprint, statusOf, type SavedBlueprint } from '../../services/aliCardApi';
import AliCardPage from './AliCardPage';
import { isBlueprintToken, untilLabel } from './blueprintLinkView';
import './aliCard.css';

/**
 * /ali/b/:token, a visitor's saved AI Blueprint (SC4.4, kit PC-10). The same blueprint they saw on the card, at the
 * numbers they saved, with the calculator still live and "Watch them work" still running. No Back and no "See the
 * other opportunities": this page is the blueprint alone. "Build this with Ali" opens the card, where Exchange is.
 *
 * An unknown, lapsed or malformed token shows the standard /ali card (the kit's rule for private links); a malformed
 * one never reaches the server. Any other failure offers Try again. nginx and the API both mark this page noindex.
 */
type State = { kind: 'loading' } | { kind: 'ready'; saved: SavedBlueprint } | { kind: 'gone' } | { kind: 'error' };

export default function AliBlueprintPage(): React.ReactElement {
  const { token } = useParams();
  const navigate = useNavigate();
  const [state, setState] = useState<State>(isBlueprintToken(token) ? { kind: 'loading' } : { kind: 'gone' });

  const load = useCallback(async (t: string) => {
    try {
      setState({ kind: 'ready', saved: await fetchSavedBlueprint(t) });
    } catch (err) {
      setState(statusOf(err) === 404 ? { kind: 'gone' } : { kind: 'error' });
    }
  }, []);

  useEffect(() => {
    if (isBlueprintToken(token)) void load(token);
    else setState({ kind: 'gone' });
  }, [token, load]);

  if (state.kind === 'gone') return <AliCardPage />;
  if (state.kind === 'loading') return <div className="ali-card"><p className="ac-state">Loading…</p></div>;
  if (state.kind === 'error') {
    return (
      <div className="ali-card"><div className="ac-state">
        <h1 className="ac-h">Your blueprint did not load</h1>
        <button type="button" className="ac-primary" onClick={() => { if (isBlueprintToken(token)) { setState({ kind: 'loading' }); void load(token); } }}>Try again</button>
      </div></div>
    );
  }

  const { saved } = state;
  const until = untilLabel(saved.expires_at);
  return (
    <div className="ali-card">
      <header className="ac-bar"><EnterpriseLockup tone="dark" /></header>
      <AiBlueprint opportunity={saved.selected} crumb={`${saved.industry_name ?? 'Your business'} / ${saved.selected.title}`}
        onBuild={() => navigate('/ali')}
        note={<p className="ac-fine ac-savednote"><i className="ri-lock-line" aria-hidden="true" />Your saved blueprint.{until ? ` This private link works until ${until}.` : ''}</p>} />
    </div>
  );
}
