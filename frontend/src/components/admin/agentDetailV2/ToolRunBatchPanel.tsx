import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  getToolRunBatch, listToolRunBatches, reviewToolRunBatch, startToolRunBatch,
  type TimerAnswer, type TimerVerdict, type TimerWatchReport, type ToolRunBatchView,
} from '../../../services/toolRunBatchApi';
import type { ToolRunReviewVerdict } from '../../../services/domainToolRunApi';

// Change request 65be66d8 (Ali, 2026-12-29). The agent runs its tool for the whole task itself, and Ali or
// Kes signs the batch off ONCE. The answers are searchable because that is how the sign-off is made: the
// approver looks up each timer on the key they hold. The key itself is never shown or sent here.

const POLL_MS = 2000;
const SHOWN = 25;
const WORDS: Record<TimerVerdict, string> = { watched: 'Watched', not_watched: 'Not watched', cannot_tell: 'Cannot tell' };
const TONE: Record<TimerVerdict, string> = { watched: 'adv2-ok', not_watched: 'adv2-bad', cannot_tell: 'adv2-warn' };
const fmtTime = (iso: string) => new Date(iso).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const names = (emails: string[]) => emails.map((e) => { const n = e.split('@')[0]; return n.charAt(0).toUpperCase() + n.slice(1); }).join(' or ') || 'an approver';
const errorText = (e: unknown, fallback: string) =>
  (e as { response?: { data?: { error?: string } } })?.response?.data?.error || fallback;

function AnswerRow({ a }: { a: TimerAnswer }) {
  return (
    <li style={{ padding: '6px 0', borderTop: '1px solid var(--adv2-rule)' }} data-testid="timer-answer">
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
        <span className={`adv2-pill ${TONE[a.verdict]}`}>{WORDS[a.verdict]}</span>
        <strong>{a.timer}</strong>
        {a.ref !== a.timer && <span className="adv2-muted" style={{ fontSize: 12.5 }}>{a.ref}</span>}
      </div>
      <p style={{ margin: '4px 0 0' }}>{a.says}. Schedule: {a.schedule.says}.</p>
      {a.limits.map((l) => <p key={l} className="adv2-muted" style={{ margin: '2px 0 0', fontSize: 12.5 }}>Note: {l}.</p>)}
    </li>
  );
}

function Report({ report }: { report: TimerWatchReport }) {
  const [query, setQuery] = useState('');
  const [verdict, setVerdict] = useState<TimerVerdict | ''>('');
  const found = useMemo(() => {
    const q = query.trim().toLowerCase();
    return report.answers.filter((a) => (!verdict || a.verdict === verdict) && (!q || `${a.timer} ${a.ref}`.toLowerCase().includes(q)));
  }, [report, query, verdict]);
  const { ellis, page_now: now, page_baseline: before } = report.sites;
  return (
    <div>
      <p style={{ margin: '8px 0 0' }}>
        <strong>{report.counts.timers} timers:</strong> {report.totals.watched} watched, {report.totals.not_watched} not watched, {report.totals.cannot_tell} cannot tell.
      </p>
      <p style={{ margin: '4px 0 0' }}>
        Counted by call site: {ellis.sites} sites, {ellis.unwatched} watched by nothing. The Operations page says {now.sites} and {now.unwatched} now, and said {before.sites} and {before.unwatched} on {before.date}.
      </p>
      {report.failed_reads.length > 0 && (
        <p className="adv2-gap" role="alert" style={{ margin: '4px 0 0' }}>
          {report.failed_reads.length} reads failed ({report.failed_reads.join(', ')}), so this batch cannot be signed as matching.
        </p>
      )}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, margin: '10px 0 0' }}>
        <input type="search" aria-label="Find a timer" placeholder="Find a timer" value={query} onChange={(e) => setQuery(e.target.value)} />
        <select aria-label="Answer" value={verdict} onChange={(e) => setVerdict(e.target.value as TimerVerdict | '')}>
          <option value="">All answers</option>
          {(Object.keys(WORDS) as TimerVerdict[]).map((v) => <option key={v} value={v}>{WORDS[v]}</option>)}
        </select>
        <span className="adv2-muted">{found.length > SHOWN ? `Showing ${SHOWN} of ${found.length}. Search to narrow.` : `${found.length} shown`}</span>
      </div>
      <ul style={{ listStyle: 'none', padding: 0, margin: '6px 0 0' }}>
        {found.slice(0, SHOWN).map((a) => <AnswerRow key={a.ref} a={a} />)}
      </ul>
    </div>
  );
}

function SignOff({ batch, onReview }: { batch: ToolRunBatchView; onReview: (v: ToolRunReviewVerdict, note?: string) => Promise<void> }) {
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  if (batch.review) {
    return (
      <p style={{ margin: '10px 0 0' }}>
        Batch signed off by {batch.review.by} on {fmtTime(batch.review.at)}: <strong>{batch.review.verdict === 'matches' ? 'matches the answer key' : 'does not match'}</strong>
        {batch.review.note && <> · “{batch.review.note}”</>}
      </p>
    );
  }
  if (!batch.can_sign_off) return <p className="adv2-muted" style={{ margin: '10px 0 0' }}>Waiting for one sign-off from {names(batch.sign_off_by)}.</p>;
  const send = async (v: ToolRunReviewVerdict) => { setBusy(true); try { await onReview(v, note.trim() || undefined); } finally { setBusy(false); } };
  const failed = (batch.report?.failed_reads.length ?? 0) > 0;
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center', marginTop: 10 }}>
      <span>One sign-off for all {batch.planned_runs} runs: do the answers match your key?</span>
      <button type="button" className="adv2-btn" disabled={busy || failed} onClick={() => send('matches')}>Yes, sign off the batch</button>
      <input aria-label="Sign-off note" placeholder="Note (needed for No)" value={note} maxLength={2000} onChange={(e) => setNote(e.target.value)} style={{ minWidth: 200 }} />
      <button type="button" className="adv2-btn" disabled={busy || !note.trim()} onClick={() => send('does_not_match')}>No</button>
    </div>
  );
}

export default function ToolRunBatchPanel({ agentId, toolName, runnable }: { agentId: string; toolName: string; runnable: boolean }) {
  const [batches, setBatches] = useState<ToolRunBatchView[]>([]);
  const [open, setOpen] = useState<ToolRunBatchView | null>(null);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const show = useCallback(async (id: string) => {
    try { setOpen(await getToolRunBatch(agentId, id)); } catch (e) { setError(errorText(e, 'Could not load that batch.')); }
  }, [agentId]);

  useEffect(() => {
    let gone = false;
    listToolRunBatches(agentId, toolName)
      .then((list) => { if (gone) return; setBatches(list); if (list[0]) void show(list[0].id); })
      .catch((e) => { if (!gone) setError(errorText(e, 'Could not load past batches.')); });
    return () => { gone = true; };
  }, [agentId, toolName, show]);

  // Follow a running batch until it finishes. A batch the server lost (a deploy half way) stays `running`
  // until the next start, so this only keeps asking while the panel is open.
  useEffect(() => {
    if (open?.status !== 'running') return undefined;
    const t = setTimeout(() => { void show(open.id); }, POLL_MS);
    return () => clearTimeout(t);
  }, [open, show]);

  const start = async () => {
    setStarting(true); setError(null);
    try {
      const b = await startToolRunBatch(agentId, toolName);
      setBatches((prev) => [b, ...prev.filter((x) => x.id !== b.id)]);
      setOpen(b);
    } catch (e) { setError(errorText(e, 'The batch could not start.')); } finally { setStarting(false); }
  };

  const review = async (v: ToolRunReviewVerdict, note?: string) => {
    if (!open) return;
    try {
      const b = await reviewToolRunBatch(agentId, open.id, v, note);
      setOpen(b); setBatches((prev) => prev.map((x) => (x.id === b.id ? b : x))); setError(null);
    } catch (e) { setError(errorText(e, 'The sign-off was not saved.')); }
  };

  const running = open?.status === 'running';
  const older = batches.filter((b) => b.id !== open?.id);
  return (
    <div style={{ marginTop: 12, paddingTop: 10, borderTop: '1px solid var(--adv2-rule)' }} data-testid="batch-panel">
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center' }}>
        <strong>Every timer, in one batch</strong>
        <button type="button" className="adv2-btn" onClick={start} disabled={!runnable || starting || running}>
          {running ? 'Agent is running…' : 'Have the agent run them all'}
        </button>
      </div>
      <p className="adv2-muted" style={{ margin: '6px 0 0', fontSize: 12.5 }}>The agent makes every run itself and answers for each timer. The batch gets one sign-off.</p>
      {error && <p className="adv2-gap" role="alert" style={{ margin: '8px 0 0' }}>{error}</p>}
      {open && (
        <div style={{ marginTop: 10 }} data-testid="open-batch">
          <p className="adv2-muted" style={{ margin: 0 }} aria-live="polite">
            {running ? `Running: ${open.runs_done} of ${open.planned_runs} runs done` : `${open.status === 'complete' ? 'Complete' : `Failed (${open.failure_class})`}: ${open.runs_done} of ${open.planned_runs} runs`}
            {' '}· asked for by {open.started_by} · {fmtTime(open.created_at)} · commit {open.source_commit.slice(0, 9)}
          </p>
          {open.report && <Report report={open.report} />}
          {open.status === 'complete' && <SignOff key={open.id} batch={open} onReview={review} />}
        </div>
      )}
      {older.length > 0 && (
        <div style={{ marginTop: 10 }}>
          <strong>Earlier batches</strong>
          <ul style={{ listStyle: 'none', padding: 0, margin: '4px 0 0' }}>
            {older.map((b) => (
              <li key={b.id} style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center', padding: '3px 0' }}>
                <span className="adv2-muted">{fmtTime(b.created_at)} · {b.status} · {b.review ? `signed off by ${b.review.by}` : 'not signed off'}</span>
                <button type="button" className="adv2-btn" style={{ fontSize: 12 }} onClick={() => { void show(b.id); }}>Open</button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
