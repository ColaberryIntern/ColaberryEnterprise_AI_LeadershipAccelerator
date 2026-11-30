import React, { useState } from 'react';
import { createAgent, statusOf, studioErrorMessage, type NewAgent } from '../../../services/voiceStudioApi';

/**
 * AB1.1: create a phone agent. Saves the agent and its first DRAFT only: nobody is called until a second
 * person approves it, it is published, and a route uses it. Full admins only (the server refuses others).
 */
interface Props { onCreated: (profileId: string) => void; onCancel: () => void }

export const keyFrom = (name: string): string => name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').replace(/^[^a-z]+/, '').slice(0, 60);

export default function NewAgentForm({ onCreated, onCancel }: Props): React.ReactElement {
  const [form, setForm] = useState<NewAgent>({ name: '', agentKey: '', brandSlug: 'colaberry', direction: 'outbound', prompt: '', firstMessage: '', engine: 'conversation_relay' });
  const [keyTouched, setKeyTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const set = (k: keyof NewAgent, v: string) => setForm((f) => ({ ...f, [k]: v, ...(k === 'name' && !keyTouched ? { agentKey: keyFrom(v) } : {}) }));

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true); setProblem(null);
    try {
      const r = await createAgent({ ...form, firstMessage: form.firstMessage?.trim() || undefined });
      onCreated(r.profile.id);
    } catch (err) {
      const s = statusOf(err);
      setProblem(s === 409 ? 'That agent key already belongs to another agent (keys are one agent each, in any direction). Choose a different key.'
        : s === 403 ? 'Creating an agent needs a full administrator.'
        : studioErrorMessage(err, 'The agent could not be created. Check the fields and try again.'));
    } finally { setBusy(false); }
  };

  return (
    <form className="card border-0 shadow-sm mb-3" onSubmit={(e) => { void submit(e); }} aria-label="New phone agent">
      <div className="card-header bg-white fw-semibold">New phone agent</div>
      <div className="card-body">
        <p className="small text-muted">Creates the agent and its first draft. Nobody is called until a second person approves it, it is published, and a route uses it.</p>
        <div className="row g-2">
          <div className="col-md-6"><label className="form-label small" htmlFor="na-name">Name</label>
            <input id="na-name" className="form-control form-control-sm" required minLength={3} maxLength={120} value={form.name} onChange={(e) => set('name', e.target.value)} placeholder="Admissions follow-up" /></div>
          <div className="col-md-6"><label className="form-label small" htmlFor="na-key">Agent key</label>
            <input id="na-key" className="form-control form-control-sm" required pattern="[a-z][a-z0-9-]{2,59}" aria-describedby="na-key-help" value={form.agentKey} onChange={(e) => { setKeyTouched(true); set('agentKey', e.target.value); }} />
            <div id="na-key-help" className="form-text">Lowercase letters, digits and dashes. Permanent, and one agent per key.</div></div>
          <div className="col-md-6"><label className="form-label small" htmlFor="na-brand">Brand</label>
            <input id="na-brand" className="form-control form-control-sm" required pattern="[a-z0-9][a-z0-9-]{1,59}" value={form.brandSlug ?? 'colaberry'} onChange={(e) => set('brandSlug', e.target.value)} /></div>
          <div className="col-md-6"><label className="form-label small" htmlFor="na-dir">Direction</label>
            <select id="na-dir" className="form-select form-select-sm" value={form.direction} onChange={(e) => set('direction', e.target.value)}>
              <option value="outbound">Outbound (we call)</option><option value="inbound">Inbound (they call)</option><option value="both">Both</option>
            </select></div>
          <div className="col-md-6"><label className="form-label small" htmlFor="na-engine">Engine</label>
            <select id="na-engine" className="form-select form-select-sm" value={form.engine} onChange={(e) => set('engine', e.target.value)}>
              <option value="conversation_relay">Engine A: Relay and OpenAI (recommended)</option><option value="openai_realtime">Engine B: OpenAI Realtime</option>
            </select></div>
          <div className="col-12"><label className="form-label small" htmlFor="na-prompt">What the agent does (prompt)</label>
            <textarea id="na-prompt" className="form-control form-control-sm" rows={6} required minLength={20} maxLength={50000} value={form.prompt} onChange={(e) => set('prompt', e.target.value)} /></div>
          <div className="col-12"><label className="form-label small" htmlFor="na-first">First message (optional)</label>
            <input id="na-first" className="form-control form-control-sm" maxLength={1000} value={form.firstMessage ?? ''} onChange={(e) => set('firstMessage', e.target.value)} />
            <div className="form-text">The AI disclosure is always spoken first.</div></div>
        </div>
        {problem && <div className="alert alert-danger small mt-3 mb-0" role="alert">{problem}</div>}
        <div className="d-flex gap-2 mt-3">
          <button type="submit" className="btn btn-primary btn-sm" disabled={busy}>{busy ? 'Creating...' : 'Create agent and draft'}</button>
          <button type="button" className="btn btn-outline-secondary btn-sm" onClick={onCancel} disabled={busy}>Cancel</button>
        </div>
      </div>
    </form>
  );
}
