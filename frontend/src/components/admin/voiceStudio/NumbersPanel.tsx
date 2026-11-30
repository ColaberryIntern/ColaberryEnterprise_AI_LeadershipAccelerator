import React, { useState } from 'react';
import { SectionCard, StatusBadge } from '../shell';
import { assignNumber, registerNumber, setNumberInbound, statusOf, studioErrorMessage, type AgentCard, type NumberRow } from '../../../services/voiceStudioApi';

/**
 * Numbers (VS3.4, made editable in AB2.2). Shown by reference, never as a phone number. Full admins can:
 * register a number we already own (by its Twilio SID) as a Test Lab line; choose the agent its inbound
 * calls speak (that agent's published version); and turn inbound answering on or off. On needs the typed
 * phrase. Only Test Lab lines can be changed here, and nothing here changes the line at Twilio: pointing a
 * real line at us stays a separate step the owner approves. The server checks every rule; this explains them.
 */
interface Props { numbers: NumberRow[]; agents: AgentCard[] | null; onChanged: () => void }

const capabilityText = (c: Record<string, unknown>): string => {
  const on = Object.keys(c ?? {}).filter((k) => c[k] === true);
  return on.length ? `Can do ${on.join(', ')}` : 'Capabilities not recorded';
};
type Inbound = { enabled?: boolean; hours?: string; fallback?: string };
const inboundOf = (n: NumberRow): Inbound => (n.routing_policy as { inbound?: Inbound })?.inbound ?? {};
const inboundOn = (n: NumberRow): boolean => inboundOf(n).enabled === true;
/** On/off keeps the hours and fallback already set (for example by the voice:numbers:inbound script). */
const keep = (n: NumberRow) => ({ hours: inboundOf(n).hours, fallback: inboundOf(n).fallback });
const phrase = (ref: string) => `ANSWER CALLS TO ${ref}`;

const REASON: Record<string, string> = {
  held_by_another_tenant: 'that number already belongs to another line (such as Cory or Cora) and is not moved',
  reference_taken: 'another number already uses that reference',
  not_on_our_account: 'that SID is not a number on our Twilio account',
  twilio_unavailable: 'Twilio did not answer; try again',
  not_voice_capable: 'that number cannot take calls',
  not_an_active_test_line: 'only an active Test Lab line can be changed here',
  agent_is_outbound_only: 'that agent only makes calls; choose an inbound agent',
  brand_mismatch: 'that agent speaks for another brand than this line',
  agent_not_found: 'that agent no longer exists',
  number_not_found: 'that number no longer exists',
};
function refusal(e: unknown, fallback: string): string {
  const reason = (e as { response?: { data?: { reason?: unknown } } })?.response?.data?.reason;
  if (typeof reason === 'string') return REASON[reason] ?? reason.replace(/_/g, ' ');
  return statusOf(e) === 403 ? 'this needs a full administrator' : studioErrorMessage(e, fallback);
}

export default function NumbersPanel({ numbers, agents, onChanged }: Props): React.ReactElement {
  const [msg, setMsg] = useState<{ tone: 'success' | 'danger'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [sid, setSid] = useState('');
  const [ref, setRef] = useState('');
  const [choice, setChoice] = useState<Record<string, string>>({});
  const [confirming, setConfirming] = useState<string | null>(null); // number id awaiting the typed phrase
  const [typed, setTyped] = useState('');
  const inboundAgents = (agents ?? []).filter((a) => a.profile.direction !== 'outbound');

  const run = async (fn: () => Promise<string>, fallback: string) => {
    setBusy(true); setMsg(null);
    try { setMsg({ tone: 'success', text: await fn() }); onChanged(); } catch (e) { setMsg({ tone: 'danger', text: `Not done: ${refusal(e, fallback)}.` }); } finally { setBusy(false); }
  };
  const register = (e: React.FormEvent) => { e.preventDefault(); void run(async () => {
    const r = await registerNumber(sid.trim(), ref.trim());
    setSid(''); setRef('');
    return `${r.created ? 'Registered' : 'Already registered:'} ${r.number.numberRef} (${r.number.last4}) as a Test Lab line. Nothing changed at Twilio.`;
  }, 'the number was not registered'); };
  const assign = (n: NumberRow) => run(async () => {
    const id = choice[n.id] ?? n.assigned_profile_id ?? '';
    await assignNumber(n.id, id || null);
    const name = inboundAgents.find((a) => a.profile.id === id)?.profile.name;
    return id ? `${n.number_ref} now answers with ${name ?? 'the chosen agent'} (its published version) when inbound is on.` : `${n.number_ref} has no agent; inbound calls use the test profile.`;
  }, 'the agent was not changed');
  const toggle = (n: NumberRow, on: boolean) => run(async () => {
    await setNumberInbound(n.id, on, on ? typed : undefined, keep(n));
    setConfirming(null); setTyped('');
    return on ? `Inbound answering is on for ${n.number_ref}. Callers reach it only once the line points at us at Twilio.` : `Inbound answering is off for ${n.number_ref}.`;
  }, 'inbound was not changed');

  return (
    <SectionCard title="Numbers" icon="sim-card-line" subtitle="Only numbers we already own. Nothing here buys, ports or repoints a number at Twilio.">
      <div role="status" aria-live="polite">{msg && <div className={`alert alert-${msg.tone} small`} data-testid="number-msg">{msg.text}</div>}</div>
      {numbers.length === 0 ? <p className="text-muted small">No numbers registered.</p> : (
        <ul className="list-unstyled mb-3 d-grid gap-3" data-testid="numbers">
          {numbers.map((n) => {
            const editable = n.test_line === true && n.status === 'active';
            const current = choice[n.id] ?? n.assigned_profile_id ?? '';
            return (
              <li key={n.id} className="border-bottom pb-2">
                <div className="d-flex justify-content-between align-items-start gap-2">
                  <span><strong>{n.number_ref}</strong><br /><span className="small text-muted">{n.provider}, {n.ownership === 'owned' ? 'owned by us' : `held by ${n.ownership}`}{n.brand_slug ? `, ${n.brand_slug}` : ''}{n.test_line ? ', Test Lab line' : ''}<br />{capabilityText(n.capabilities)}. Inbound {inboundOn(n) ? 'on' : 'off'}. Agent: {n.assigned_agent ?? 'none (test profile)'}</span></span>
                  <StatusBadge label={n.status} />
                </div>
                {editable && (
                  <div className="d-flex flex-wrap gap-2 align-items-end mt-2">
                    <div><label className="form-label small mb-0" htmlFor={`na-${n.id}`}>Inbound agent</label>
                      <select id={`na-${n.id}`} className="form-select form-select-sm" value={current} disabled={agents === null} onChange={(e) => setChoice((c) => ({ ...c, [n.id]: e.target.value }))}>
                        <option value="">None (test profile)</option>
                        {inboundAgents.map((a) => <option key={a.profile.id} value={a.profile.id}>{a.profile.name}{a.active ? ` (v${a.active.version} published)` : ' (nothing published: uses the test profile)'}</option>)}
                      </select></div>
                    <button type="button" className="btn btn-sm btn-outline-primary" disabled={busy || current === (n.assigned_profile_id ?? '')} onClick={() => { void assign(n); }}>Save agent</button>
                    {inboundOn(n)
                      ? <button type="button" className="btn btn-sm btn-outline-secondary" disabled={busy} onClick={() => { void toggle(n, false); }}>Turn inbound off</button>
                      : <button type="button" className="btn btn-sm btn-outline-danger" disabled={busy} onClick={() => { setConfirming(n.id); setTyped(''); }}>Turn inbound on</button>}
                  </div>
                )}
                {confirming === n.id && (
                  <div className="mt-2">
                    <label className="form-label small" htmlFor={`ni-${n.id}`}>Type {phrase(n.number_ref)} to let our agent answer this line</label>
                    <div className="d-flex gap-2">
                      <input id={`ni-${n.id}`} className="form-control form-control-sm" value={typed} onChange={(e) => setTyped(e.target.value)} />
                      <button type="button" className="btn btn-sm btn-danger" disabled={busy || typed !== phrase(n.number_ref)} onClick={() => { void toggle(n, true); }}>Turn on</button>
                      <button type="button" className="btn btn-sm btn-link" onClick={() => setConfirming(null)}>Cancel</button>
                    </div>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
      <form onSubmit={register} aria-label="Register a number we own">
        <div className="small fw-semibold mb-1">Register a number we own</div>
        <div className="row g-2 align-items-end">
          <div className="col-md-6"><label className="form-label small" htmlFor="nr-sid">Twilio number SID</label>
            <input id="nr-sid" className="form-control form-control-sm font-monospace" required pattern="PN[0-9a-fA-F]{32}" value={sid} onChange={(e) => setSid(e.target.value)} aria-describedby="nr-sid-help" />
            <div id="nr-sid-help" className="form-text">The PN... id from Twilio, never the phone number.</div></div>
          <div className="col-md-4"><label className="form-label small" htmlFor="nr-ref">Reference</label>
            <input id="nr-ref" className="form-control form-control-sm" required pattern="[a-z0-9-]{2,100}" value={ref} onChange={(e) => setRef(e.target.value)} placeholder="admissions-test" /></div>
          <div className="col-md-2"><button type="submit" className="btn btn-sm btn-primary w-100" disabled={busy}>Register</button></div>
        </div>
      </form>
    </SectionCard>
  );
}
