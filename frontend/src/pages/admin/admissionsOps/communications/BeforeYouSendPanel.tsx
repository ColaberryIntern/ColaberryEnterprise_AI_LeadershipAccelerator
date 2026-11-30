import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { checkDraft, type CommsChannel, type DraftCheck, type ThreadPayload } from '../../../../services/admissionsOpsCommunicationsApi';
import { newRequestId, postIntent } from '../../../../services/admissionsOpsApi';
import { centralTime } from '../today/todayFormat';

/**
 * Before you send (AO7.2): promises already made, other open conversations, consent per channel, and for a draft the
 * recipients (more than one is level 5), the channel's opt-out and the policy check against Knowledge. The draft only
 * ever goes to Approvals; nothing here sends.
 */
const CHANNEL: Record<CommsChannel, string> = { email: 'Email', sms: 'Text', voice: 'Call' };

export function DraftBox({ thread }: { thread: ThreadPayload }): React.ReactElement {
  const [body, setBody] = useState('');
  const [recipients, setRecipients] = useState('');
  const [channel, setChannel] = useState<CommsChannel>('email');
  const [check, setCheck] = useState<DraftCheck | null>(null);
  const [state, setState] = useState<'idle' | 'checking' | 'queued' | 'failed'>('idle');
  const input = { body: body.trim(), recipients: recipients.trim(), channel };
  const runCheck = async () => {
    setState('checking'); setCheck(null);
    try { setCheck(await checkDraft(thread.ref, input)); setState('idle'); } catch { setState('failed'); }
  };
  const queue = async () => {
    try {
      const r = await postIntent({ request_id: newRequestId(), type: 'invoke', screen: 'communications', action: 'communications.draftMessage',
        params: { threadRef: thread.ref, recipients: input.recipients, channel, body: input.body, title: `Message to ${thread.name}` } });
      setState(r.outcome === 'sent_to_approval' ? 'queued' : 'failed');
    } catch { setState('failed'); }
  };
  return (
    <div className="small" data-testid="comms-draft">
      <label className="form-label" htmlFor="comms-to">To (one person; more than one is level 5)</label>
      <input id="comms-to" className="form-control form-control-sm mb-2" value={recipients} onChange={(e) => { setRecipients(e.target.value); setCheck(null); }} />
      <label className="form-label" htmlFor="comms-channel">Channel</label>
      <select id="comms-channel" className="form-select form-select-sm mb-2" value={channel} onChange={(e) => { setChannel(e.target.value as CommsChannel); setCheck(null); }}>
        {(Object.keys(CHANNEL) as CommsChannel[]).map((c) => <option key={c} value={c}>{CHANNEL[c]}</option>)}
      </select>
      <label className="form-label" htmlFor="comms-body">Draft</label>
      <textarea id="comms-body" className="form-control form-control-sm mb-2" rows={5} value={body} onChange={(e) => { setBody(e.target.value); setCheck(null); }} />
      <button type="button" className="btn btn-sm btn-outline-primary me-2" disabled={!input.body || !input.recipients || state === 'checking'} onClick={runCheck}>Check before sending</button>
      {check && <button type="button" className="btn btn-sm btn-primary" onClick={queue} data-testid="comms-queue">Send to Approvals (level {check.level})</button>}
      <div aria-live="polite">
        {state === 'failed' && <p className="text-danger mt-2 mb-0" data-testid="comms-draft-failed">That did not go through. Nothing was sent.</p>}
        {state === 'queued' && <p className="mt-2 mb-0" data-testid="comms-draft-queued">Waiting in <Link to="/admin/admissions-ops/approvals">Approvals</Link>. Nothing was sent.</p>}
        {check && (
          <ul className="mt-2 mb-0 ps-3" data-testid="comms-check">
            {check.bulk_note && <li className="text-danger" data-testid="comms-bulk">{check.bulk_note}</li>}
            {check.consent_note && <li className="text-danger" data-testid="comms-optout">{check.consent_note}</li>}
            {check.policy.map((p) => p.state === 'covered'
              ? <li key={p.topic}>Mentions {p.label}: covered by {p.policy.title} (version {p.policy.version}, in effect {p.policy.effective_on}).</li>
              : <li key={p.topic} className="text-danger" data-testid={`comms-policy-${p.topic}`}>{p.note}</li>)}
            {check.clear && !check.bulk_note && <li data-testid="comms-clear">No opt-out on this channel and no policy question.</li>}
          </ul>
        )}
      </div>
    </div>
  );
}

export default function BeforeYouSendPanel({ thread }: { thread: ThreadPayload }): React.ReactElement {
  const b = thread.before_you_send;
  return (
    <div data-testid="comms-before">
      <h3 className="h6">Before you send</h3>
      <p className="small mb-1"><strong>Promises already made.</strong> <span className="ops-muted">{b.commitments_note}</span></p>
      {!b.commitments.length ? <p className="ops-muted small" data-testid="comms-no-commitments">None found in this thread.</p> : (
        <ul className="small ps-3" data-testid="comms-commitments">{b.commitments.map((c, i) => <li key={i}>{centralTime(c.at)} ({c.channel}): {c.sentence}</li>)}</ul>
      )}
      <p className="small mb-1"><strong>Other open conversations.</strong></p>
      {!b.open.length ? <p className="ops-muted small" data-testid="comms-no-open">None open.</p> : (
        <ul className="small ps-3" data-testid="comms-open">{b.open.map((o, i) => <li key={i}>{o.link ? <Link to={o.link}>{o.label}</Link> : o.label}</li>)}</ul>
      )}
      <p className="small mb-1"><strong>Consent.</strong></p>
      <ul className="small ps-3" data-testid="comms-consent">
        {b.consent.map((c) => <li key={c.channel} data-state={c.state} className={c.state === 'opted_out' ? 'text-danger' : undefined}>
          {CHANNEL[c.channel]}: {c.state === 'opted_out' ? `opted out (${c.source}, ${c.since?.slice(0, 10)})` : 'no opt-out on file'}</li>)}
      </ul>
      <DraftBox thread={thread} />
    </div>
  );
}
