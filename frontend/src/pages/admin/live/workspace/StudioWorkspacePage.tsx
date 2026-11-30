import React, { useCallback, useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { getWorkspace, type Workspace } from '../../../../services/weeklyLiveWorkspaceApi';
import StudioRail from '../StudioRail';
import StudioSetupPage from '../StudioSetupPage';
import '../studioSetup.css';
import '../plan/plan.css';
import './workspace.css';
import LiveTab from './LiveTab';
import SessionTab from './SessionTab';

/**
 * The class workspace (WL4.3) at /admin/live/studio/:sessionId. Tabs: Session (the Accelerator row and
 * its actions, deck, Jackie's brief, storyline, before-air checklist), Setup (the Studio setup form that
 * lived on this route before), Live (the room during class, WL5.3), and Content and Hub, which fill in with their phases.
 *
 * Like the setup page it replaces, it opens in its own tab and cold-renders from the URL alone. A login
 * that cannot read the workspace (not a full administrator) still gets the Setup tab, as before.
 */
const TABS = [['session', 'Session'], ['setup', 'Setup'], ['live', 'Live'], ['content', 'Content'], ['hub', 'Hub']] as const;
type Tab = (typeof TABS)[number][0];
const LATER: Record<'content' | 'hub', string> = {
  content: 'The content plan for this class (long video, Shorts, quote cards, posts) arrives with a later release.',
  hub: 'Uploads, approvals and scheduling arrive with a later release.',
};

export default function StudioWorkspacePage(): React.ReactElement {
  const { sessionId = '' } = useParams<{ sessionId: string }>();
  const [ws, setWs] = useState<Workspace | null>(null);
  const [state, setState] = useState<'loading' | 'ok' | 'refused' | 'missing' | 'error'>('loading');
  const [tab, setTab] = useState<Tab>('session');

  const load = useCallback(async () => {
    try { setWs(await getWorkspace(sessionId)); setState('ok'); } catch (e) {
      const status = (e as { response?: { status?: number } })?.response?.status;
      setState(status === 401 || status === 403 ? 'refused' : status === 404 ? 'missing' : 'error');
    }
  }, [sessionId]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => { if (state === 'refused') setTab('setup'); }, [state]);

  const visible = state === 'refused' ? TABS.filter(([k]) => k === 'setup') : TABS;
  const onTabKey = (e: React.KeyboardEvent) => {
    const i = visible.findIndex(([k]) => k === tab);
    const next = e.key === 'ArrowRight' ? i + 1 : e.key === 'ArrowLeft' ? i - 1 : null;
    if (next === null) return;
    const k = visible[(next + visible.length) % visible.length][0];
    setTab(k); document.getElementById(`ws-tab-${k}`)?.focus();
  };

  return (
    <div className="cls-root">
      <StudioRail />
      <div className="cls-shell">
        <header className="cls-head">
          <h1 className="cls-title">{ws?.session.title || 'Class workspace'}</h1>
          {ws && <p className="cls-sub">{ws.session.cohortName} · {ws.session.date} at {ws.session.start.slice(0, 5)} Central{ws.plan?.topic ? ` · Topic score ${ws.plan.topic.score}` : ''}</p>}
          {state === 'missing' && <p className="cls-sub">That class could not be found. The link may be out of date, or the class may have been deleted.</p>}
          {state === 'error' && <p className="cls-note cls-note-error" role="alert">The workspace could not be loaded. Reload the page to try again.</p>}
        </header>
        {state !== 'missing' && (
          <div className="clp-tabs" role="tablist" aria-label="Class workspace" onKeyDown={onTabKey} data-testid="ws-tabs">
            {visible.map(([k, label]) => (
              <button key={k} type="button" role="tab" id={`ws-tab-${k}`} aria-selected={tab === k} aria-controls={`ws-panel-${k}`} tabIndex={tab === k ? 0 : -1} className="clp-tab" onClick={() => setTab(k)}>{label}</button>
            ))}
          </div>
        )}
        {ws && tab === 'session' && <div role="tabpanel" id="ws-panel-session" aria-labelledby="ws-tab-session"><SessionTab ws={ws} onChanged={load} /></div>}
        {tab === 'setup' && state !== 'missing' && <div role="tabpanel" id="ws-panel-setup" aria-labelledby="ws-tab-setup"><StudioSetupPage embedded /></div>}
        {ws && tab === 'live' && <div role="tabpanel" id="ws-panel-live" aria-labelledby="ws-tab-live"><LiveTab sessionId={ws.session.id} /></div>}
        {(tab === 'content' || tab === 'hub') && (
          <div role="tabpanel" id={`ws-panel-${tab}`} aria-labelledby={`ws-tab-${tab}`}><section className="cls-card"><p className="cls-empty">{LATER[tab]}</p></section></div>
        )}
      </div>
    </div>
  );
}
