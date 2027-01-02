import React, { useCallback, useEffect, useState } from 'react';
import { errorOf, getPickupCall, startPickupTest, type Job, type PickupCall } from '../../../services/flyerJobApi';
import { boxReadyMessage, callStateText, isRunning, missingForPickup } from './boxReady';
import { centralTime } from './flyerJobFormat';

/**
 * Pickup (FJ3): the "your box is ready" message to paste into the TaskRabbit chat, and a test of the call that asks the
 * shop about the order. Test calls ring only the server's own test number; calls to shops are not connected.
 */
const POLL_MS = 4000;

function BoxReady({ job }: { job: Job }): React.ReactElement {
  const [text, setText] = useState(() => boxReadyMessage(job));
  const [note, setNote] = useState<string | null>(null);
  const missing = missingForPickup(job);
  const copy = async () => {
    try { await navigator.clipboard.writeText(text); setNote('Copied. Paste it into the TaskRabbit chat.'); }
    catch { setNote('This browser would not copy it. Select the text and copy it yourself.'); }
  };
  return (
    <>
      <label className="form-label small mb-1" htmlFor="fjc-text">Message for the tasker</label>
      <textarea id="fjc-text" className="form-control form-control-sm" rows={8} value={text} onChange={(e) => { setText(e.target.value); setNote(null); }} />
      {missing.length > 0 && <p className="small text-danger mb-0 mt-1">Not saved under Pickup yet: {missing.join(', ')}.</p>}
      <div className="mt-2"><button type="button" className="btn btn-primary btn-sm" onClick={() => void copy()}>Copy message</button>{' '}
        <span className="small text-muted" role="status">{note ?? 'Nothing is sent from here.'}</span></div>
    </>
  );
}

function CallTest({ jobId }: { jobId: string }): React.ReactElement {
  const [view, setView] = useState<PickupCall | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(async () => {
    try { setView(await getPickupCall(jobId)); } catch (err) { setError(errorOf(err) ?? 'The call status could not load.'); }
  }, [jobId]);
  useEffect(() => { void load(); }, [load]);
  const last = view?.last_call ?? null;
  const running = isRunning(last, Date.now());
  useEffect(() => {
    if (!running) return undefined;
    const t = setInterval(() => void load(), POLL_MS);
    return () => clearInterval(t);
  }, [running, load]);

  const call = async () => {
    setBusy(true);
    setError(null);
    try { await startPickupTest(jobId, last?.id ?? null); } catch (err) { setError(errorOf(err) ?? 'The test call may not have started. Check its status before trying again.'); }
    await load();
    setBusy(false);
  };

  return (
    <>
      <p className="small mb-2">An AI caller asks if the order is ready, if the pickup name is on it, and when the shop closes. <strong>Calls to shops are off.</strong> This button rings your test number, where you play the shop.</p>
      <button type="button" className="btn btn-outline-primary btn-sm" disabled={!view || Boolean(view.blocked) || busy || running} onClick={() => void call()}>
        {busy || running ? 'Calling...' : 'Call my test number'}
      </button>
      {view?.blocked && <p className="small text-muted mb-0 mt-2">{view.blocked}</p>}
      {view?.script && view.script.status !== 'published' && <p className="small text-muted mb-0 mt-2">The script is version {view.script.version}, not published yet.</p>}
      {last && <p className="small mb-0 mt-2" role="status">{callStateText(last.state)} <span className="text-muted">Started {centralTime(last.created_at)} CT. Test calls are not recorded or written down.</span></p>}
      {error && <p className="text-danger small mb-0 mt-2" role="alert">{error}</p>}
    </>
  );
}

export default function PickupCheckPanel({ job }: { job: Job }): React.ReactElement {
  const saved = JSON.stringify(job.pickup);
  return (
    <div className="fja-panel">
      <h3>Tell the tasker the box is ready</h3>
      <BoxReady key={saved} job={job} />
      <h3 className="mt-3">Check the order by phone (test)</h3>
      <CallTest key={`${job.id}${saved}`} jobId={job.id} />
    </div>
  );
}
