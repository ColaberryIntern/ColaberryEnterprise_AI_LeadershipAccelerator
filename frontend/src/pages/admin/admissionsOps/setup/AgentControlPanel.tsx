import React, { useCallback, useEffect, useState } from 'react';
import { SectionCard } from '../../../../components/admin/shell';
import { getMode, setAgentEnabled, setMode, type ModeState } from '../../../../services/admissionsOpsGuideApi';
import { AGENT_NAME } from '../agentConfig';

/**
 * The agent's controls in Setup (AO9.1): the global switch (turns the agent off for everyone; every agent request is then
 * refused and logged) and Guide mode for a person (a permission: owners and admins turn it on). Answer is the default.
 * Operate is not built. Everyone else sees the state, not the controls.
 */
export default function AgentControlPanel(): React.ReactElement {
  const [m, setM] = useState<ModeState | null>(null);
  const [person, setPerson] = useState('');
  const [msg, setMsg] = useState<string | null>(null);
  const load = useCallback(() => { getMode().then(setM).catch(() => setMsg('The agent settings did not load.')); }, []);
  useEffect(() => { load(); }, [load]);
  if (!m) return <SectionCard title={`${AGENT_NAME} controls`} icon="robot-2-line"><p className="small ops-muted mb-0" role="status">{msg ?? 'Loading.'}</p></SectionCard>;
  const flip = async () => {
    try { const r = await setAgentEnabled(!m.enabled); setMsg(r.enabled ? `${AGENT_NAME} is on.` : `${AGENT_NAME} is off for everyone. Every request it sends is refused and logged.`); load(); }
    catch { setMsg('The switch was not changed.'); }
  };
  const grant = async (mode: 'guide' | 'answer') => {
    try { await setMode(person.trim(), mode); setMsg(`${person.trim()} is now in ${mode === 'guide' ? 'Guide' : 'Answer'} mode.`); }
    catch { setMsg('Not changed. Use their email address; only owners and admins turn Guide on.'); }
  };
  return (
    <SectionCard title={`${AGENT_NAME} controls`} subtitle="Guide mode moves the screen and points things out; it never changes data." icon="robot-2-line">
      <p className="small mb-2" data-testid="agent-state">{AGENT_NAME} is <strong>{m.enabled ? 'on' : 'off for everyone'}</strong>. You are in {m.mode === 'guide' ? 'Guide' : 'Answer'} mode.</p>
      {m.may_raise ? (
        <div className="small" data-testid="agent-controls">
          <button type="button" className={`btn btn-sm ${m.enabled ? 'btn-outline-danger' : 'btn-primary'}`} onClick={flip}>{m.enabled ? `Turn ${AGENT_NAME} off for everyone` : `Turn ${AGENT_NAME} on`}</button>
          <div className="row g-2 mt-2 align-items-end">
            <div className="col-sm-6"><label className="form-label" htmlFor="guide-person">Person (email)</label><input id="guide-person" className="form-control form-control-sm" value={person} onChange={(e) => setPerson(e.target.value)} /></div>
            <div className="col-sm-6"><button type="button" className="btn btn-sm btn-outline-primary me-2" disabled={!person.trim()} onClick={() => grant('guide')}>Turn Guide on</button>
              <button type="button" className="btn btn-sm btn-outline-secondary" disabled={!person.trim()} onClick={() => grant('answer')}>Back to Answer</button></div>
          </div>
        </div>
      ) : <p className="small ops-muted mb-0" data-testid="agent-no-controls">Owners and admins turn Guide on for a person and switch {AGENT_NAME} off for everyone.</p>}
      {msg && <p className="small mt-2 mb-0" aria-live="polite" data-testid="agent-msg">{msg}</p>}
    </SectionCard>
  );
}
