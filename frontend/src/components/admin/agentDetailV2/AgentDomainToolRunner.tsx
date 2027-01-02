import React, { useCallback, useEffect, useState } from 'react';
import {
  listDomainToolRuns, listDomainTools, reviewDomainToolRun, runDomainTool,
  type DomainToolStatus, type HealthSnapshotsResult, type ToolRunView, type ToolRunReviewVerdict,
} from '../../../services/domainToolRunApi';
import { timeAgo } from '../shell/trust';
import TimerRegistryCard, { isTimerRecord, timerSummary } from './TimerRegistryCard';
import ToolRunBatchPanel from './ToolRunBatchPanel';
import { BATCH_TOOLS } from '../../../services/toolRunBatchApi';

// CC-20261203-q7dn. Ali, 2026-12-03: "should be a tool and then attached to the button and we should
// be able to tell the difference between a human and machine running it."
//
// The tools BUILT for this agent (domainAgentTools.ts on the server), each with a Run button. The
// server runs the tool as the agent and records the signed-in person as the runner; runs the
// agent's own software makes later are recorded as a machine. Every run in the list says which,
// in words and with a distinct badge, never colour alone.
//
// Renders NOTHING when the agent has no built tools, or when the caller may not see them (403):
// a permission boundary is not a failure and must not read like one. Any other error is shown.

const fmtTime = (iso: string) => new Date(iso).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const STATUS_TONE: Record<string, string> = { healthy: 'adv2-ok', degraded: 'adv2-warn', critical: 'adv2-bad' };

function isHealth(r: unknown): r is HealthSnapshotsResult {
  return !!r && typeof r === 'object' && (r as { status?: unknown }).status === 'ok' && 'latest' in (r as object) && 'freshness' in (r as object);
}

/** Who ran it: the word "Person" or "Machine" on a pill whose tone differs, so it never rests on colour alone. No emoji (house style). */
export function RunnerBadge({ run }: { run: ToolRunView }) {
  const human = run.run_by.kind === 'human';
  return (
    <span className={`adv2-pill ${human ? 'adv2-ok' : 'adv2-warn'}`} title={run.run_by.identity} data-runner={run.run_by.kind}>
      {human ? 'Person' : 'Machine'}: {run.run_by.identity}
    </span>
  );
}

/** The health card: the answer read_curriculum_health_snapshots gave, laid out to be checked at a glance. */
export function HealthCard({ result }: { result: HealthSnapshotsResult }) {
  const { latest, freshness, last_status_change: change } = result;
  return (
    <div data-testid="health-card">
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'baseline' }}>
        <span className={`adv2-pill ${STATUS_TONE[latest.status] ?? 'adv2-bad'}`}>{latest.status.toUpperCase()}</span>
        <strong>Score {latest.health_score}/100</strong>
        <span className="adv2-muted">Scanned {fmtTime(latest.scanned_at)} ({freshness.age_minutes} min ago)</span>
      </div>
      <p style={{ margin: '8px 0 0' }} className={freshness.overdue ? 'adv2-gap' : undefined} role={freshness.overdue ? 'alert' : undefined}>
        {freshness.overdue
          ? `✕ Overdue: the last scan was ${freshness.age_minutes} min ago (it runs every ${freshness.schedule_minutes} min; stale after ${freshness.stale_after_minutes}).`
          : `✓ Scan is on schedule (every ${freshness.schedule_minutes} min; stale after ${freshness.stale_after_minutes}).`}
      </p>
      <p style={{ margin: '4px 0 0' }}>
        {change ? `Status changed ${change.from} → ${change.to} at ${fmtTime(change.at)}.` : result.last_status_change_note}
      </p>
      <p style={{ margin: '4px 0 0' }}>
        {result.gaps.length === 0
          ? `Gaps: none in the last ${result.scans_examined} scans.`
          : `Gaps: ${result.gaps.map((g) => `${g.minutes} min before ${fmtTime(g.before)}`).join('; ')}.`}
      </p>
      {latest.findings_total > 0 && (
        <div style={{ marginTop: 8 }}>
          <strong>Findings ({latest.findings_total})</strong>
          <ul style={{ margin: '4px 0 0', paddingLeft: 18 }}>
            {latest.findings.map((f, i) => (
              <li key={i}>{f.severity} · {f.category} · {f.message}{f.count != null ? ` (${f.count})` : ''}</li>
            ))}
          </ul>
        </div>
      )}
      {result.note && <p className="adv2-muted" style={{ margin: '6px 0 0' }}>{result.note}</p>}
      <p className="adv2-muted" style={{ margin: '6px 0 0', fontSize: 12.5 }}>{result.judgment}</p>
    </div>
  );
}

/** The answer of one run: the health card when it is one, otherwise the plain error or the raw answer. */
function RunAnswer({ run }: { run: ToolRunView }) {
  const r = run.result as { error?: string; message?: string; status?: string; note?: string } | null;
  if (isHealth(run.result)) return <HealthCard result={run.result} />;
  if (isTimerRecord(run.result)) return <TimerRegistryCard result={run.result} />;
  if (r && r.status === 'no_data') return <p className="adv2-gap">{r.note}</p>;
  if (r && r.error) return <p className="adv2-gap" role="alert">{r.message || r.error}</p>;
  return <pre style={{ whiteSpace: 'pre-wrap', fontSize: 12 }}>{JSON.stringify(run.result, null, 2)}</pre>;
}

/** "ali@colaberry.com" -> "Ali": how the approvers read in a sentence. */
export const approverNames = (emails: string[]) =>
  emails.map((e) => { const n = e.split('@')[0]; return n.charAt(0).toUpperCase() + n.slice(1); }).join(' or ') || 'an approver';

/**
 * Sign-off. Ali, 2026-12-03: "Approver for each Step 4 run of the curriculum health scan: Kes or me.
 * Either of us can sign off a run." Only an approver sees Yes / No; everyone else sees who the run
 * is waiting for. The server enforces the same rule (403 NotApprover); this only avoids offering a
 * button that would be refused.
 */
function ReviewControls({ run, tool, onReview }: { run: ToolRunView; tool: DomainToolStatus; onReview: (v: ToolRunReviewVerdict, note?: string) => Promise<void> }) {
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  if (run.review) {
    return (
      <p className="adv2-muted" style={{ margin: '8px 0 0' }}>
        Signed off by {run.review.by}: <strong>{run.review.verdict === 'matches' ? 'matches the Health tab' : 'does not match'}</strong>
        {run.review.note && <> · “{run.review.note}”</>}
      </p>
    );
  }
  if (!run.id) return <p className="adv2-gap" style={{ margin: '8px 0 0' }}>This run could not be recorded, so it cannot be signed off.</p>;
  if (!tool.can_sign_off) {
    return <p className="adv2-muted" style={{ margin: '8px 0 0' }} data-testid="awaiting-sign-off">Waiting for sign-off from {approverNames(tool.sign_off_by)}.</p>;
  }
  const send = async (v: ToolRunReviewVerdict) => { setBusy(true); try { await onReview(v, note.trim() || undefined); } finally { setBusy(false); } };
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center', marginTop: 10 }}>
      <span>Sign off: does this match the Health tab?</span>
      <button type="button" className="adv2-btn" disabled={busy} onClick={() => send('matches')}>Yes</button>
      <input aria-label="What was different" placeholder="If not, what was different?" value={note} onChange={(e) => setNote(e.target.value)} style={{ minWidth: 200 }} />
      <button type="button" className="adv2-btn" disabled={busy || !note.trim()} onClick={() => send('does_not_match')}>No</button>
    </div>
  );
}

function ToolRunnerCard({ agentId, tool }: { agentId: string; tool: DomainToolStatus }) {
  const [runs, setRuns] = useState<ToolRunView[]>([]);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showRaw, setShowRaw] = useState(false);
  // The tool's required inputs (e.g. read_timer_registry_entry's `timer`), typed in before Run.
  const needs = tool.required_inputs ?? [];
  const [inputs, setInputs] = useState<Record<string, string>>({});
  const missing = needs.some((n) => !(inputs[n] ?? '').trim());

  const refresh = useCallback(() => listDomainToolRuns(agentId, tool.tool_name).then(setRuns)
    .catch((e) => setError(e?.response?.data?.error || 'Could not load past runs.')), [agentId, tool.tool_name]);
  useEffect(() => { refresh(); }, [refresh]);

  const run = async () => {
    setRunning(true); setError(null);
    const args = Object.fromEntries(needs.map((n) => [n, (inputs[n] ?? '').trim()]));
    try { const r = await (needs.length ? runDomainTool(agentId, tool.tool_name, args) : runDomainTool(agentId, tool.tool_name)); setRuns((prev) => [r, ...prev.filter((p) => p.id !== r.id)]); }
    catch (e: any) { setError(e?.response?.data?.error || 'The tool could not run.'); }
    finally { setRunning(false); }
  };
  /** Saves a sign-off; true when it was saved, so a caller can keep its panel open on a failure. */
  const review = async (runId: string, v: ToolRunReviewVerdict, note?: string): Promise<boolean> => {
    try { const r = await reviewDomainToolRun(agentId, runId, v, note); setRuns((prev) => prev.map((p) => (p.id === r.id ? r : p))); return true; }
    catch (e: any) { setError(e?.response?.data?.error || 'The review was not saved.'); return false; }
  };

  // Which earlier run is open for sign-off. One at a time, so an approver reads the answer they
  // are signing and a row of Yes buttons is never one stray click away from a bulk sign-off.
  // BC 10628052703: only the newest run could be signed, so every earlier run waited forever.
  const [openId, setOpenId] = useState<string | null>(null);

  const [latest, ...older] = runs;
  return (
    <div className="adv2-tool" style={{ display: 'block' }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center' }}>
        <code>{tool.tool_name}</code>
        {needs.map((n) => (
          <label key={n} style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}>
            <span>{n}</span>
            <input
              type="text" value={inputs[n] ?? ''} maxLength={100} aria-label={`${tool.tool_name} ${n}`}
              onChange={(e) => setInputs((prev) => ({ ...prev, [n]: e.target.value }))}
              onKeyDown={(e) => { if (e.key === 'Enter' && tool.runnable && !running && !missing) run(); }}
            />
          </label>
        ))}
        <button type="button" className="adv2-btn" onClick={run} disabled={!tool.runnable || running || missing} title={tool.why_not ?? (missing ? `Type the ${needs.join(', ')} first` : 'Run it now as yourself')}>
          {running ? 'Running…' : 'Run'}
        </button>
        {!tool.runnable && <span className="adv2-pill adv2-warn">{tool.why_not}</span>}
      </div>
      <p className="adv2-muted" style={{ margin: '6px 0 0', fontSize: 12.5 }}>{tool.description}</p>
      {error && <p className="adv2-gap" role="alert" style={{ margin: '8px 0 0' }}>{error}</p>}
      {BATCH_TOOLS.includes(tool.tool_name) && <ToolRunBatchPanel agentId={agentId} toolName={tool.tool_name} runnable={tool.runnable} />}

      {latest && (
        <div style={{ marginTop: 12, paddingTop: 10, borderTop: '1px solid var(--adv2-rule)' }} data-testid="latest-run">
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center', marginBottom: 8 }}>
            <strong>Latest run</strong> <RunnerBadge run={latest} />
            <span className="adv2-muted">{timeAgo(latest.created_at)} · {latest.duration_ms} ms</span>
            {!latest.recorded && <span className="adv2-pill adv2-bad">not recorded</span>}
          </div>
          <RunAnswer run={latest} />
          <ReviewControls run={latest} tool={tool} onReview={async (v, n) => { await review(latest.id as string, v, n); }} />
          <button type="button" className="adv2-btn" style={{ marginTop: 8, fontSize: 12 }} onClick={() => setShowRaw((x) => !x)} aria-expanded={showRaw}>
            {showRaw ? 'Hide raw answer' : 'Show raw answer'}
          </button>
          {showRaw && <pre style={{ whiteSpace: 'pre-wrap', fontSize: 12 }}>{JSON.stringify(latest.result, null, 2)}</pre>}
        </div>
      )}

      {older.length > 0 && (
        <div style={{ marginTop: 12 }}>
          <strong>Earlier runs</strong>
          <ul style={{ listStyle: 'none', padding: 0, margin: '6px 0 0' }}>
            {older.map((r) => {
              const canOpen = !r.review && !!r.id && tool.can_sign_off;
              const open = canOpen && openId === r.id;
              return (
                <li key={r.id ?? r.created_at} style={{ padding: '4px 0' }} data-testid="earlier-run">
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
                    <span className="adv2-muted">{fmtTime(r.created_at)}</span>
                    <RunnerBadge run={r} />
                    <span>{isHealth(r.result) ? `${r.result.latest.status}, ${r.result.latest.health_score}/100${r.result.freshness.overdue ? ', overdue' : ''}` : isTimerRecord(r.result) ? timerSummary(r.result) : r.ok ? 'answered' : 'failed'}</span>
                    <span className="adv2-muted">{r.review ? `${r.review.verdict === 'matches' ? '✓ signed off' : '✕ signed off as not matching'} by ${r.review.by}` : 'awaiting sign-off'}</span>
                    {canOpen && (
                      <button type="button" className="adv2-btn" style={{ fontSize: 12 }} aria-expanded={open}
                        onClick={() => setOpenId(open ? null : (r.id as string))}>
                        {open ? 'Close' : 'Review and sign off'}
                      </button>
                    )}
                  </div>
                  {open && (
                    <div style={{ margin: '8px 0 4px', padding: '10px 12px', border: '1px solid var(--adv2-rule)', borderRadius: 6 }} data-testid="earlier-run-review">
                      <RunAnswer run={r} />
                      <ReviewControls run={r} tool={tool} onReview={async (v, n) => { if (await review(r.id as string, v, n)) setOpenId(null); }} />
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </div>
  );
}

export default function AgentDomainToolRunner({ agentId }: { agentId: string }) {
  const [tools, setTools] = useState<DomainToolStatus[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    listDomainTools(agentId)
      .then((t) => { if (!cancelled) setTools(t); })
      .catch((e) => {
        if (cancelled) return;
        const status = e?.response?.status;
        if (status === 403 || status === 404) setTools([]);
        else setError(e?.response?.data?.error || 'Could not load this agent\'s tools.');
      });
    return () => { cancelled = true; };
  }, [agentId]);

  if (error) return <section className="adv2-card"><h2>Run a tool</h2><p className="adv2-gap" style={{ padding: '0 18px 16px' }}>{error}</p></section>;
  if (!tools || tools.length === 0) return null;
  return (
    <section className="adv2-card">
      <h2>Run a tool <span className="adv2-hint">built for this agent · every run records who ran it, a person or a machine, and who signed it off</span></h2>
      {tools.map((t) => <ToolRunnerCard key={t.tool_name} agentId={agentId} tool={t} />)}
    </section>
  );
}
