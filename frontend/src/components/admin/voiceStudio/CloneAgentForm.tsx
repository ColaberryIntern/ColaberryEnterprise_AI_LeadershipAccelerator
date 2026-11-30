import React, { useState } from 'react';
import { cloneAgent, statusOf, studioErrorMessage, type AgentCard } from '../../../services/voiceStudioApi';
import { keyFrom } from './NewAgentForm';

/**
 * AB1.4: clone an agent. The new agent gets its own key and one DRAFT copying the source's current
 * version (its published one, else its newest that is not retired). The source is not changed, and the
 * copy calls nobody until a second person approves it, it is published, and a route uses it.
 */
interface Props { source: AgentCard['profile']; onCloned: (profileId: string) => void; onCancel: () => void }

export default function CloneAgentForm({ source, onCloned, onCancel }: Props): React.ReactElement {
  const [name, setName] = useState(`${source.name} copy`.slice(0, 120));
  const [agentKey, setKey] = useState(keyFrom(`${source.agent_key}-copy`));
  const [keyTouched, setKeyTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true); setProblem(null);
    try {
      onCloned((await cloneAgent(source.id, { name, agentKey })).profile.id);
    } catch (err) {
      const s = statusOf(err);
      const code = (err as { response?: { data?: { error?: string } } })?.response?.data?.error;
      setProblem(code === 'AgentKeyTaken' ? 'That agent key already belongs to another agent. Choose a different key.'
        : code === 'NothingToClone' ? 'This agent has no version to copy yet.'
        : s === 403 ? 'Cloning an agent needs a full administrator.'
        : studioErrorMessage(err, 'The agent could not be cloned. Try again.'));
    } finally { setBusy(false); }
  };

  return (
    <form className="card border-0 shadow-sm mb-3" onSubmit={(e) => { void submit(e); }} aria-label={`Clone ${source.name}`}>
      <div className="card-header bg-white fw-semibold">Clone {source.name}</div>
      <div className="card-body">
        <p className="small text-muted">Makes a new agent with one draft copied from this agent&apos;s current version. This agent is not changed.</p>
        <div className="row g-2">
          <div className="col-md-6"><label className="form-label small" htmlFor="ca-name">New name</label>
            <input id="ca-name" className="form-control form-control-sm" required minLength={3} maxLength={120} value={name}
              onChange={(e) => { setName(e.target.value); if (!keyTouched) setKey(keyFrom(e.target.value)); }} /></div>
          <div className="col-md-6"><label className="form-label small" htmlFor="ca-key">New agent key</label>
            <input id="ca-key" className="form-control form-control-sm" required pattern="[a-z][a-z0-9-]{2,59}" aria-describedby="ca-key-help" value={agentKey}
              onChange={(e) => { setKeyTouched(true); setKey(e.target.value); }} />
            <div id="ca-key-help" className="form-text">Lowercase letters, digits and dashes. Permanent, and one agent per key.</div></div>
        </div>
        {problem && <div className="alert alert-danger small mt-3 mb-0" role="alert">{problem}</div>}
        <div className="d-flex gap-2 mt-3">
          <button type="submit" className="btn btn-primary btn-sm" disabled={busy}>{busy ? 'Cloning...' : 'Clone as a new draft agent'}</button>
          <button type="button" className="btn btn-outline-secondary btn-sm" onClick={onCancel} disabled={busy}>Cancel</button>
        </div>
      </div>
    </form>
  );
}
