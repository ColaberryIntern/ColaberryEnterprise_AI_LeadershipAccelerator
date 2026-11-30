import React, { useCallback, useEffect, useState } from 'react';
import { SectionCard, StatusBadge } from '../shell';
import { createCustomTool, listCustomTools, setCustomToolStatus, statusOf, studioErrorMessage, type CustomToolRow, type NewCustomTool } from '../../../services/voiceStudioApi';

/**
 * AB3.1: an agent's custom tools. A tool calls an outside HTTPS endpoint the owner has allowed
 * (VOICE_WEBHOOK_ALLOWED_HOSTS), with checked input and a signed request. A tool that changes something
 * ("needs approval") is never run on a call, because calls have no human approval step. The signing secret
 * is shown once, right after the tool is created. Full admins only (the server checks).
 */
type FieldType = 'string' | 'number' | 'integer' | 'boolean';
const parseFields = (text: string): NewCustomTool['inputSchema'] | null => {
  const properties: NewCustomTool['inputSchema']['properties'] = {};
  const required: string[] = [];
  for (const line of text.split('\n').map((l) => l.trim()).filter(Boolean)) {
    const m = line.match(/^([a-z][a-z0-9_]{0,39})(\?)?\s*:\s*(string|number|integer|boolean)$/);
    if (!m) return null;
    properties[m[1]] = { type: m[3] as FieldType };
    if (!m[2]) required.push(m[1]);
  }
  return Object.keys(properties).length ? { type: 'object', properties, ...(required.length ? { required } : {}) } : null;
};
const REASON: Record<string, string> = {
  EndpointNotAllowed: 'that host is not on the owner list of allowed webhook hosts',
  CodedAgent: 'this agent uses the tools set in code; custom tools are for agents made in the console',
  ToolNameTaken: 'this agent already has a tool with that name',
};

export default function CustomToolsPanel({ profileId }: { profileId: string }): React.ReactElement {
  const [tools, setTools] = useState<CustomToolRow[]>([]);
  const [allowlistSet, setAllowlistSet] = useState(true);
  const [form, setForm] = useState({ name: '', description: '', endpointUrl: '', fields: 'order_id: string', mode: 'read_only' as NewCustomTool['mode'] });
  const [secret, setSecret] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ tone: 'success' | 'danger'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => { listCustomTools(profileId).then((r) => { setTools(r.tools); setAllowlistSet(r.allowlistSet); }).catch(() => setTools([])); }, [profileId]);
  useEffect(() => { load(); setSecret(null); setMsg(null); }, [load]);

  const create = async (e: React.FormEvent) => {
    e.preventDefault();
    const inputSchema = parseFields(form.fields);
    if (!inputSchema) { setMsg({ tone: 'danger', text: 'Fields: one per line as name: string|number|integer|boolean (add ? after the name if optional).' }); return; }
    setBusy(true); setMsg(null); setSecret(null);
    try {
      const r = await createCustomTool(profileId, { name: form.name, description: form.description, endpointUrl: form.endpointUrl, timeoutMs: 5000, mode: form.mode, inputSchema });
      setSecret(r.signingSecret);
      setMsg({ tone: 'success', text: `Tool ${form.name} created. Add it to a version's tools to use it on calls.` });
      setForm((f) => ({ ...f, name: '', description: '', endpointUrl: '' }));
      load();
    } catch (err) {
      const code = (err as { response?: { data?: { error?: string; issues?: string[] } } })?.response?.data;
      setMsg({ tone: 'danger', text: `Not created: ${code?.error && REASON[code.error] ? REASON[code.error] : statusOf(err) === 403 ? 'this needs a full administrator' : code?.issues?.[0] ?? studioErrorMessage(err, 'try again')}.` });
    } finally { setBusy(false); }
  };
  const toggle = async (t: CustomToolRow) => {
    setMsg(null);
    try { await setCustomToolStatus(profileId, t.id, t.status === 'active' ? 'disabled' : 'active'); load(); } catch (err) { setMsg({ tone: 'danger', text: studioErrorMessage(err, 'The tool was not changed.') }); }
  };

  return (
    <SectionCard title="Custom tools" icon="plug-line" subtitle="Lookups this agent can make on an outside system you allow.">
      <div role="status" aria-live="polite">{msg && <div className={`alert alert-${msg.tone} small`} data-testid="tool-msg">{msg.text}</div>}</div>
      {!allowlistSet && <div className="alert alert-warning small" data-testid="tool-no-allowlist">No webhook hosts are allowed on this server yet (VOICE_WEBHOOK_ALLOWED_HOSTS), so no custom tool can be created or reach anything.</div>}
      {secret && (
        <div className="alert alert-info small" data-testid="tool-secret">
          Signing secret, shown only now: <code className="user-select-all">{secret}</code><br />Give it to the endpoint owner so it can check X-Colaberry-Signature.
        </div>
      )}
      {tools.length === 0 ? <p className="small text-muted" data-testid="tools-empty">No custom tools yet.</p> : (
        <ul className="list-unstyled d-grid gap-2 mb-3" data-testid="custom-tools">
          {tools.map((t) => (
            <li key={t.id} className="d-flex justify-content-between align-items-start gap-2 border-bottom pb-2">
              <span className="small"><strong className="font-monospace">{t.name}</strong>: {t.description}<br /><span className="text-muted">{new URL(t.endpoint_url).hostname}, {t.mode === 'read_only' ? 'read-only' : 'needs approval: never runs on a call'}</span></span>
              <span className="d-flex gap-1 align-items-center"><StatusBadge label={t.status} tone={t.status === 'active' ? 'success' : 'neutral'} />
                <button type="button" className="btn btn-sm btn-link" onClick={() => { void toggle(t); }}>{t.status === 'active' ? 'Disable' : 'Enable'}</button></span>
            </li>
          ))}
        </ul>
      )}
      <form onSubmit={(e) => { void create(e); }} aria-label="New custom tool">
        <div className="row g-2">
          <div className="col-md-4"><label className="form-label small" htmlFor="ct-name">Name</label>
            <input id="ct-name" className="form-control form-control-sm font-monospace" required pattern="[a-z][a-z0-9_]{1,63}" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="check_order" /></div>
          <div className="col-md-8"><label className="form-label small" htmlFor="ct-url">Endpoint (https, an allowed host)</label>
            <input id="ct-url" className="form-control form-control-sm" required type="url" value={form.endpointUrl} onChange={(e) => setForm({ ...form, endpointUrl: e.target.value })} placeholder="https://partner.example.com/lookup" /></div>
          <div className="col-12"><label className="form-label small" htmlFor="ct-desc">What it does (the agent reads this)</label>
            <input id="ct-desc" className="form-control form-control-sm" required minLength={10} maxLength={300} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} /></div>
          <div className="col-md-8"><label className="form-label small" htmlFor="ct-fields">Fields, one per line (name: type; name? = optional)</label>
            <textarea id="ct-fields" className="form-control form-control-sm font-monospace" rows={3} value={form.fields} onChange={(e) => setForm({ ...form, fields: e.target.value })} /></div>
          <div className="col-md-4"><label className="form-label small" htmlFor="ct-mode">Kind</label>
            <select id="ct-mode" className="form-select form-select-sm" value={form.mode} onChange={(e) => setForm({ ...form, mode: e.target.value as NewCustomTool['mode'] })}>
              <option value="read_only">Read-only lookup</option><option value="approval_required">Changes something (needs approval)</option>
            </select></div>
        </div>
        <button type="submit" className="btn btn-sm btn-primary mt-2" disabled={busy}>Create tool</button>
      </form>
    </SectionCard>
  );
}
