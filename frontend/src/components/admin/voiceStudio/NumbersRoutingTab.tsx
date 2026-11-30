import React, { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { EmptyState, SectionCard, StatusBadge } from '../shell';
import {
  applyRoute, listAgents, listNumbers, listRoutes, statusOf, studioErrorMessage, validateRoute, type AgentCard, type NumberRow, type RouteChange, type RouteRow, type RouteValidation,
} from '../../../services/voiceStudioApi';
import { ENGINE_LABEL } from './voiceStudioFormat';
import { publishedOptions, routeTarget } from './routeUsage';

/**
 * Numbers & Routing (VS3.4). Numbers are shown by reference, never as a phone number. A route change
 * is validated first (which shows its impact) and applied second; the server refuses to apply a
 * change that was not validated exactly as sent. Nothing here buys, ports or releases a number.
 */
const MODES = ['legacy', 'shadow', 'test', 'canary', 'live', 'disabled'] as const;

const toChange = (r: RouteRow): RouteChange => ({
  pathKey: r.path_key, callType: r.call_type, brandSlug: r.brand_slug, mode: r.mode, canaryPercent: r.canary_percent, versionId: r.version_id,
  fallback: { kind: r.fallback?.kind ?? 'legacy', ...(r.fallback?.ref ? { ref: r.fallback.ref } : {}), ...(r.fallback?.audience?.length ? { audience: r.fallback.audience } : {}) },
});

const fallbackText = (f: RouteRow['fallback']): string => (f?.kind ? `${f.kind.replace('_', ' ')}${f.ref ? ` (${f.ref})` : ''}` : 'not set');
const capabilityText = (c: Record<string, unknown>): string => {
  const on = Object.keys(c ?? {}).filter((k) => c[k] === true);
  return on.length ? `Can do ${on.join(', ')}` : 'Capabilities not recorded';
};
const policyText = (p: Record<string, unknown>): string => (Object.keys(p ?? {}).length ? `Inbound policy: ${Object.keys(p).join(', ')}` : 'No inbound mapping yet');

/** Editing another field must never drop the approved audience. */
const keepAudience = (c: RouteChange) => (c.fallback.audience?.length ? { audience: c.fallback.audience } : {});

const NEW_ROUTE: RouteChange = { pathKey: '', callType: 'interest', brandSlug: 'colaberry', mode: 'shadow', canaryPercent: 0, versionId: null, fallback: { kind: 'legacy' } };

export default function NumbersRoutingTab(): React.ReactElement {
  const [numbers, setNumbers] = useState<NumberRow[] | null>(null);
  const [routes, setRoutes] = useState<RouteRow[] | null>(null);
  const [off, setOff] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [edit, setEdit] = useState<{ id: string | null; change: RouteChange } | null>(null);
  const [check, setCheck] = useState<RouteValidation | null>(null);
  const [msg, setMsg] = useState<{ tone: 'success' | 'danger'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [agents, setAgents] = useState<AgentCard[] | null>(null); // null until loaded (or if it failed)
  const [agentsFailed, setAgentsFailed] = useState(false);
  // AB2.1: "Use on route" from an agent arrives with ?version=<published version id>. It fills in the FIRST route
  // opened, then is removed from the address, so a later Change on another route keeps that route's own version.
  const [params, setParams] = useSearchParams();
  const wanted = params.get('version');

  const load = useCallback(() => {
    Promise.all([listNumbers(), listRoutes()])
      .then(([n, r]) => { setNumbers(n); setRoutes(r); setOff(false); })
      .catch((e) => { if (statusOf(e) === 404) setOff(true); else setError(studioErrorMessage(e, 'Numbers and routes could not be loaded.')); });
    // The agent list only labels versions and feeds the picker; failing to load it must not hide numbers and routes.
    listAgents().then((a) => { setAgents(a); setAgentsFailed(false); }).catch(() => setAgentsFailed(true));
  }, []);
  useEffect(() => { load(); }, [load]);

  if (off) return <EmptyState icon="toggle-line" title="Voice Studio is switched off on this server" description="An administrator turns it on with VOICE_STUDIO_UI_ENABLED. Calls are not affected either way." />;
  if (error) return <div className="alert alert-danger" role="alert">{error}</div>;
  if (!numbers || !routes) return <div className="text-center py-5"><div className="spinner-border text-primary" role="status"><span className="visually-hidden">Loading</span></div></div>;

  const options = publishedOptions(agents ?? []);
  const preselect = wanted && options.some((o) => o.id === wanted) ? options.find((o) => o.id === wanted)! : null;
  /** Opening the editor with a version chosen on the agent page puts that version in; nothing is applied yet. */
  const open = (id: string | null, c: RouteChange) => {
    setEdit({ id, change: preselect ? { ...c, versionId: preselect.id } : c }); setCheck(null);
    if (wanted) setParams((p) => { const n = new URLSearchParams(p); n.delete('version'); return n; }, { replace: true }); // used once
  };
  const known = agents; // null: the agent list has not loaded (or failed), so nothing is claimed about a version
  const current = edit ? routeTarget(edit.change.versionId, known) : null;

  const change = <K extends keyof RouteChange>(k: K, v: RouteChange[K]) => { setCheck(null); setEdit((e) => (e ? { ...e, change: { ...e.change, [k]: v } } : e)); };
  const act = async (fn: () => Promise<void>, fallback: string) => { setBusy(true); setMsg(null); try { await fn(); } catch (e) { setMsg({ tone: 'danger', text: studioErrorMessage(e, fallback) }); } finally { setBusy(false); } };
  const validate = () => act(async () => { setCheck(await validateRoute(edit!.id, edit!.change)); }, 'Validation could not run.');
  const apply = () => act(async () => {
    if (!check || !check.ok) return;
    await applyRoute(edit!.id, edit!.change, check.validationToken);
    setMsg({ tone: 'success', text: 'Route change applied.' });
    setEdit(null); setCheck(null); load();
  }, 'The change was not applied. Validate it again.');

  return (
    <div className="row g-3">
      <div className="col-lg-5">
        <SectionCard title="Numbers" icon="sim-card-line" subtitle="Owned numbers can be pointed at our engines. Nothing here buys or ports a number.">
          {numbers.length === 0 ? <p className="text-muted small mb-0">No numbers registered.</p> : (
            <ul className="list-unstyled mb-0 d-grid gap-2" data-testid="numbers">
              {numbers.map((n) => (
                <li key={n.id} className="d-flex justify-content-between align-items-start gap-2">
                  <span><strong>{n.number_ref}</strong><br /><span className="small text-muted">{n.provider}, {n.ownership === 'owned' ? 'owned by us' : `held by ${n.ownership}`}{n.brand_slug ? `, ${n.brand_slug}` : ''}<br />{capabilityText(n.capabilities)}. {policyText(n.routing_policy)}</span></span>
                  <StatusBadge label={n.status} />
                </li>
              ))}
            </ul>
          )}
        </SectionCard>
      </div>
      <div className="col-lg-7">
        <SectionCard title="Routes" icon="route-line" actions={<button type="button" className="btn btn-sm btn-outline-primary" onClick={() => open(null, { ...NEW_ROUTE })}>New route</button>}>
          {preselect && !edit && <div className="alert alert-info small" data-testid="use-on-route">To use <strong>{preselect.label}</strong>, choose Change on a route (or New route). It is filled in for you; nothing moves until you validate and apply.</div>}
          {agentsFailed && <div className="alert alert-warning small" data-testid="agents-failed">Agents could not be loaded, so versions show by id and cannot be picked. Reload to try again.</div>}
          {wanted && !preselect && agents !== null && <div className="alert alert-warning small" data-testid="use-on-route-stale">That version is not published, so no route can use it. Publish it first.</div>}
          {routes.length === 0 ? <p className="text-muted small mb-0" data-testid="routes-empty">No routes yet. Today every call uses Synthflow.</p> : (
            <div className="table-responsive">
              <table className="table table-sm align-middle mb-0">
                <thead className="table-light"><tr><th scope="col">Path</th><th scope="col">Mode</th><th scope="col">Agent</th><th scope="col">Engine</th><th scope="col">Fallback</th><th scope="col" className="text-end">Calls 7d</th><th scope="col"><span className="visually-hidden">Actions</span></th></tr></thead>
                <tbody>
                  {routes.map((r) => (
                    <tr key={r.id}>
                      <td>{r.path_key}<div className="small text-muted">{r.brand_slug}, {r.call_type}</div></td>
                      <td><StatusBadge label={r.mode === 'canary' ? `canary ${r.canary_percent}%` : r.mode} tone={r.mode === 'live' || r.mode === 'canary' ? 'warning' : 'neutral'} /></td>
                      <td className="small" data-testid={`agent-${r.id}`}>{((t) => t.kind === 'none' ? <span className="text-muted">none</span>
                        : t.kind === 'published' || t.kind === 'unknown' ? t.label
                        : <span className="text-danger">{t.label}: not published, calls fall back</span>)(routeTarget(r.version_id, known))}</td>
                      <td className="small">{ENGINE_LABEL[r.engine] ?? r.engine}</td>
                      <td className="small" data-testid={`fallback-${r.id}`}>{fallbackText(r.fallback)}</td>
                      <td className="text-end">{r.calls_7d}</td>
                      <td className="text-end"><button type="button" className="btn btn-sm btn-outline-secondary" onClick={() => open(r.id, toChange(r))}>Change</button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </SectionCard>
        {edit && (
          <div className="mt-3">
            <SectionCard title={edit.id ? `Change ${edit.change.pathKey}` : 'New route'} icon="edit-2-line">
              <div className="row g-2 mb-2">
                <div className="col-md-4"><label className="form-label small" htmlFor="vr-path">Path key</label><input id="vr-path" className="form-control form-control-sm" value={edit.change.pathKey} disabled={!!edit.id} onChange={(e) => change('pathKey', e.target.value)} /></div>
                <div className="col-md-4"><label className="form-label small" htmlFor="vr-mode">Mode</label><select id="vr-mode" className="form-select form-select-sm" value={edit.change.mode} onChange={(e) => { change('mode', e.target.value); if (e.target.value !== 'canary') change('canaryPercent', 0); }}>{MODES.map((m) => <option key={m} value={m}>{m}</option>)}</select></div>
                <div className="col-md-4"><label className="form-label small" htmlFor="vr-canary">Canary percent</label><input id="vr-canary" type="number" min={0} max={50} className="form-control form-control-sm" value={edit.change.canaryPercent} disabled={edit.change.mode !== 'canary'} onChange={(e) => change('canaryPercent', Number(e.target.value))} /></div>
                <div className="col-md-6"><label className="form-label small" htmlFor="vr-version">Agent version</label>
                  <select id="vr-version" className="form-select form-select-sm" aria-describedby="vr-version-help" value={edit.change.versionId ?? ''} onChange={(e) => change('versionId', e.target.value || null)}>
                    <option value="">None</option>
                    {current?.kind === 'not_published' && <option value={edit.change.versionId!}>{current.label} (not published: calls fall back)</option>}
                    {current?.kind === 'unknown' && <option value={edit.change.versionId!}>{current.label}</option>}
                    {options.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
                  </select>
                  <div id="vr-version-help" className="form-text">Published versions only. Test, canary and live need one.</div></div>
                <div className="col-md-6"><label className="form-label small" htmlFor="vr-fallback">Fallback</label><select id="vr-fallback" className="form-select form-select-sm" value={edit.change.fallback.kind} onChange={(e) => change('fallback', { kind: e.target.value, ...(e.target.value === 'human_line' && edit.change.fallback.ref ? { ref: edit.change.fallback.ref } : {}), ...keepAudience(edit.change) })}>{['legacy', 'human_line', 'voicemail', 'none'].map((k) => <option key={k} value={k}>{k}</option>)}</select></div>
                {edit.change.fallback.kind === 'human_line' && <div className="col-12"><label className="form-label small" htmlFor="vr-ref">Human line reference (a name such as admissions-line, never the phone number)</label><input id="vr-ref" className="form-control form-control-sm" maxLength={100} value={edit.change.fallback.ref ?? ''} onChange={(e) => change('fallback', { kind: 'human_line', ...(e.target.value ? { ref: e.target.value } : {}), ...keepAudience(edit.change) })} /></div>}
                {(edit.change.mode === 'canary' || (edit.change.fallback.audience?.length ?? 0) > 0) && <div className="col-12"><label className="form-label small" htmlFor="vr-audience">Canary audience, one reference per line (such as lead:42, never a phone number)</label><textarea id="vr-audience" className="form-control form-control-sm font-monospace" rows={3} value={(edit.change.fallback.audience ?? []).join('\n')} onChange={(e) => { const audience = e.target.value === '' ? [] : e.target.value.split('\n'); const { audience: _old, ...rest } = edit.change.fallback; change('fallback', audience.length ? { ...rest, audience } : rest); }} /></div>}
                {edit.change.mode === 'live' && <div className="col-12"><label className="form-label small" htmlFor="vr-confirm">Type MOVE REAL CALLERS to confirm</label><input id="vr-confirm" className="form-control form-control-sm" value={edit.change.confirm ?? ''} onChange={(e) => change('confirm', e.target.value)} /></div>}
              </div>
              <div className="d-flex gap-2 mb-2">
                <button type="button" className="btn btn-sm btn-outline-primary" disabled={busy} onClick={() => { void validate(); }}>Validate and show impact</button>
                <button type="button" className="btn btn-sm btn-danger" disabled={busy || !check || !check.ok} onClick={() => { void apply(); }}>Apply change</button>
                <button type="button" className="btn btn-sm btn-link" onClick={() => { setEdit(null); setCheck(null); }}>Cancel</button>
              </div>
              <div role="status" aria-live="polite">
                {check && !check.ok && <div className="alert alert-warning small mb-0" data-testid="route-issues"><ul className="mb-0">{check.issues.map((i) => <li key={i}>{i}</li>)}</ul></div>}
                {check && check.ok && <div className={`alert small mb-0 ${check.impact.movesRealCallers ? 'alert-danger' : 'alert-info'}`} data-testid="route-impact">{check.impact.summary}{check.impact.movesRealCallers && ' This moves real callers.'}</div>}
              </div>
            </SectionCard>
          </div>
        )}
      </div>
      <div className="col-12">{msg && <div className={`alert alert-${msg.tone} small`} data-testid="route-msg">{msg.text}</div>}</div>
    </div>
  );
}
