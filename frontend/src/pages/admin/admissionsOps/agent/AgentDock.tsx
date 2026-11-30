import React from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { newRequestId, postIntent } from '../../../../services/admissionsOpsApi';
import { AGENT_NAME } from '../agentConfig';
import { screenHref, type ScreenId } from '../screens';
import { actionById, manifestFor, useAgentRegistry } from './agentSurface';
import { useGuide } from './guideContext';

/**
 * The agent dock (AO2.3, kit AGENT_CONTROL_SURFACE.md section 2.1), on every screen except Ask AURA. Release 1 runs in
 * Answer mode: the agent changes nothing on the screen, and no agent is connected yet, so the instruction box says so
 * rather than pretending. The three suggestions come from the current screen's manifest; choosing one records a
 * navigate intent (one audit row) and then moves the screen. Navigation never waits on the log: if recording fails,
 * the person still gets where they asked to go.
 */
export default function AgentDock({ screenId }: { screenId: ScreenId }): React.ReactElement | null {
  const navigate = useNavigate();
  const g = useGuide();
  const [stopFailed, setStopFailed] = React.useState(false);
  // The live manifest once the screen has registered; until then (first paint, static render) its static one.
  const manifest = useAgentRegistry().find((m) => m.id === screenId) ?? manifestFor(screenId);
  if (screenId === 'agent') return null;
  const suggestions = manifest?.suggestions ?? [];

  const go = (actionId: string) => {
    const target = actionById(actionId);
    if (!target) return;
    postIntent({ request_id: newRequestId(), type: 'navigate', screen: screenId, action: actionId }).catch(() => undefined);
    navigate(screenHref(target.screen));
  };

  return (
    <section className="ops-dock" aria-label={`${AGENT_NAME}, the built-in agent`} data-testid="ops-dock">
      <div className="ops-dock-status">
        <span className={`ops-dot ${g.enabled ? 'ops-dot-ok' : 'ops-dot-down'}`} aria-hidden="true" />
        <strong>{AGENT_NAME}</strong>
        <span className="ops-dock-mode" data-testid="ops-dock-mode">{!g.enabled ? 'Turned off' : g.mode === 'guide' ? 'Guide mode' : 'Answer mode'}</span>
        <span className="ops-dock-sees">{g.mode === 'guide' && g.enabled ? 'can move this screen and point things out; changes no data' : 'sees this screen'}</span>
        {g.mode === 'guide' && (
          <button type="button" className="btn btn-sm btn-light ms-auto" onClick={() => { setStopFailed(false); g.stop().catch(() => setStopFailed(true)); }} data-testid="ops-dock-stop">Stop</button>
        )}
        {stopFailed && <span className="ops-dock-note" role="alert" data-testid="ops-dock-stop-failed">Stop did not go through. Press it again.</span>}
        {g.note && <span className="ops-dock-note" aria-live="polite" data-testid="ops-dock-note">{g.note}</span>}
      </div>
      <label className="ops-dock-ask">
        <span className="visually-hidden">Tell {AGENT_NAME} what to do or where to take you</span>
        <input type="text" className="form-control" disabled placeholder={`${AGENT_NAME} is not connected yet. It will answer here once it is plugged in.`}
          data-testid="ops-dock-input" />
      </label>
      <div className="ops-dock-suggestions">
        {suggestions.map((s) => (
          <button key={s.action} type="button" className="ops-dock-suggestion" onClick={() => go(s.action)} data-testid={`ops-dock-suggest-${s.action}`}>
            {s.label}
          </button>
        ))}
        <Link to={screenHref('agent')} className="ops-dock-open">Open {AGENT_NAME}</Link>
      </div>
    </section>
  );
}
