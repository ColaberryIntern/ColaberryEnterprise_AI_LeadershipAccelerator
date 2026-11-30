import React, { useCallback, useEffect, useState } from 'react';
import { SectionCard, StatusBadge } from '../shell';
import { createHook, listHooks, requeueDelivery, setHookStatus, statusOf, studioErrorMessage, type DeliveryRow, type HookRow } from '../../../services/voiceStudioApi';

/**
 * AB3.3: after each call of this agent ends, a signed summary goes to these addresses (owner-allowed hosts only),
 * within about five minutes. A failed send is retried after 1, 5, 30 and 120 minutes, then it is dead and shown
 * here to requeue. The transcript is included only if asked, with phone numbers removed. Full admins change things.
 */
const TONE: Record<DeliveryRow['status'], 'success' | 'warning' | 'neutral'> = { delivered: 'success', dead: 'warning', pending: 'neutral' };

export default function PostCallHooksPanel({ profileId }: { profileId: string }): React.ReactElement {
  const [hooks, setHooks] = useState<HookRow[]>([]);
  const [deliveries, setDeliveries] = useState<DeliveryRow[]>([]);
  const [allowlistSet, setAllowlistSet] = useState(true);
  const [url, setUrl] = useState('');
  const [withTranscript, setWithTranscript] = useState(false);
  const [secret, setSecret] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ tone: 'success' | 'danger'; text: string } | null>(null);

  const load = useCallback(() => { listHooks(profileId).then((r) => { setHooks(r.hooks); setDeliveries(r.deliveries); setAllowlistSet(r.allowlistSet); }).catch(() => undefined); }, [profileId]);
  useEffect(() => { load(); setSecret(null); setMsg(null); }, [load]);

  const act = async (fn: () => Promise<string>, fallback: string) => {
    setMsg(null);
    try { setMsg({ tone: 'success', text: await fn() }); load(); } catch (e) {
      const code = (e as { response?: { data?: { error?: string } } })?.response?.data?.error;
      setMsg({ tone: 'danger', text: code === 'EndpointNotAllowed' ? 'Not added: that host is not on the owner list of allowed webhook hosts.' : statusOf(e) === 403 ? 'This needs a full administrator.' : studioErrorMessage(e, fallback) });
    }
  };
  const add = (e: React.FormEvent) => { e.preventDefault(); void act(async () => {
    const r = await createHook(profileId, url.trim(), withTranscript);
    setSecret(r.signingSecret); setUrl('');
    return 'Webhook added. Calls that end from now on are sent to it.';
  }, 'The webhook was not added.'); };

  return (
    <SectionCard title="After each call" icon="send-plane-line" subtitle="A signed summary to each address below, within about five minutes.">
      <div role="status" aria-live="polite">{msg && <div className={`alert alert-${msg.tone} small`} data-testid="hook-msg">{msg.text}</div>}</div>
      {!allowlistSet && <div className="alert alert-warning small" data-testid="hook-no-allowlist">No webhook hosts are allowed on this server yet (VOICE_WEBHOOK_ALLOWED_HOSTS), so nothing can be sent.</div>}
      {secret && <div className="alert alert-info small" data-testid="hook-secret">Signing secret, shown only now: <code className="user-select-all">{secret}</code></div>}
      {hooks.length > 0 && (
        <ul className="list-unstyled d-grid gap-1 mb-2" data-testid="hooks">
          {hooks.map((h) => (
            <li key={h.id} className="d-flex justify-content-between align-items-center gap-2 small">
              <span>{new URL(h.endpoint_url).hostname}{h.include_transcript ? ', with transcript' : ''}</span>
              <span className="d-flex align-items-center gap-1"><StatusBadge label={h.status} tone={h.status === 'active' ? 'success' : 'neutral'} />
                <button type="button" className="btn btn-sm btn-link" onClick={() => { void act(async () => { await setHookStatus(profileId, h.id, h.status === 'active' ? 'disabled' : 'active'); return h.status === 'active' ? 'Webhook paused.' : 'Webhook on.'; }, 'Not changed.'); }}>{h.status === 'active' ? 'Pause' : 'Resume'}</button></span>
            </li>
          ))}
        </ul>
      )}
      <form onSubmit={add} aria-label="Add a webhook" className="mb-3">
        <label className="form-label small" htmlFor="hk-url">Address (https, an allowed host)</label>
        <div className="d-flex gap-2 align-items-center flex-wrap">
          <input id="hk-url" type="url" required className="form-control form-control-sm" style={{ maxWidth: 360 }} value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://crm.example.com/voice" />
          <div className="form-check mb-0"><input id="hk-tx" type="checkbox" className="form-check-input" checked={withTranscript} onChange={(e) => setWithTranscript(e.target.checked)} />
            <label className="form-check-label small" htmlFor="hk-tx">Include the transcript (phone numbers removed)</label></div>
          <button type="submit" className="btn btn-sm btn-outline-primary">Add</button>
        </div>
      </form>
      {deliveries.length > 0 && (
        <div className="table-responsive">
          <table className="table table-sm small mb-0" data-testid="deliveries">
            <thead className="table-light"><tr><th scope="col">Call</th><th scope="col">To</th><th scope="col">Status</th><th scope="col" className="text-end">Tries</th><th scope="col"><span className="visually-hidden">Action</span></th></tr></thead>
            <tbody>{deliveries.map((d) => (
              <tr key={d.id}>
                <td className="font-monospace">{d.call_id.slice(0, 8)}</td><td>{new URL(d.endpoint_url).hostname}</td>
                <td><StatusBadge label={d.status === 'dead' ? `failed (${d.last_error_class ?? 'error'})` : d.status} tone={TONE[d.status]} /></td>
                <td className="text-end">{d.attempts}</td>
                <td className="text-end">{d.status === 'dead' && <button type="button" className="btn btn-sm btn-link" onClick={() => { void act(async () => { await requeueDelivery(profileId, d.id); return 'Queued to send again.'; }, 'Not requeued.'); }}>Send again</button>}</td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      )}
    </SectionCard>
  );
}
