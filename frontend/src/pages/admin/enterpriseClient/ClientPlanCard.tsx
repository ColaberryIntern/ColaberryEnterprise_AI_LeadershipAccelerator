import React, { useCallback, useEffect, useState } from 'react';
import api from '../../../utils/api';
import { SectionCard, StatusBadge } from '../../../components/admin/shell';
import type { Tone } from '../../../components/admin/shell/StatusBadge';
import { PlanFlags, PlanNotesEditor, PlanOutline, PlanPages, PlanSources } from './ClientPlanParts';
import { day, errorOf, type ClientPlanReview, type PlanNotes } from './clientTypes';

/**
 * 2026-12-29 (Ali: "harden this process to make sure this doesn't happen again"): a client's full build plan waits
 * here. He reads what was flagged, answers open questions, builds it again if needed, and approves it. Until then no
 * build task exists. The server decides who may approve and re-checks everything; this card only shows and asks.
 */
export const POLL_MS = 15_000;

type Headline = { tone: Tone; badge: string; say: string };

export function planHeadline(r: ClientPlanReview): Headline {
  const p = r.plan;
  if (!r.project) return { tone: 'neutral', badge: 'Not started', say: 'The plan is written after their demo starts.' };
  if (r.running) return { tone: 'info', badge: 'Writing', say: 'The plan is being written from every source. This takes a few minutes.' };
  if (p?.status === 'approved') return { tone: 'success', badge: 'Approved', say: `${r.storiesOnBoard} stories are on the board. Approved ${day(p.at)}.` };
  if (r.storiesOnBoard) return { tone: 'neutral', badge: 'Tasks loaded', say: `${r.storiesOnBoard} stories are already on the board, so a new plan is not written here.` };
  if (p?.status === 'failed') return { tone: 'danger', badge: 'Failed', say: `The last try did not finish${p.error_class ? ` (${p.error_class})` : ''}.${p.sha ? ' The plan before it is still here.' : ' You can build it again.'}` };
  if (p) return { tone: 'warning', badge: 'Waiting for your approval', say: `${p.stories} stories and ${p.requirements} requirements in ${p.releases} releases, written ${day(p.at)}. No tasks are loaded yet.` };
  return { tone: 'neutral', badge: 'No plan yet', say: 'It is written by itself once the interview and research are done. You can also start it now.' };
}

export default function ClientPlanCard({ clientId }: { clientId: string }): React.ReactElement {
  const [r, setR] = useState<ClientPlanReview | null>(null);
  const [notes, setNotes] = useState<PlanNotes | null>(null);
  const [checked, setChecked] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState('');
  const base = `/api/admin/enterprise-clients/${clientId}/plan`;

  const load = useCallback(async () => {
    try {
      const next = (await api.get(base)).data.plan as ClientPlanReview;
      setR(next);
      setNotes((mine) => mine ?? next.notes); // never over what is being typed
    } catch (e) {
      setError(errorOf(e));
    }
  }, [base]);
  useEffect(() => { load(); }, [load]);

  const waiting = Boolean(r?.running || r?.pages?.state === 'building');
  useEffect(() => {
    if (!waiting) return undefined;
    const t = setInterval(load, POLL_MS);
    return () => clearInterval(t);
  }, [waiting, load]);

  // What was ticked belongs to the plan it was ticked for.
  const sha = r?.plan?.sha;
  useEffect(() => { setChecked(new Set()); }, [sha]);

  const act = async (run: () => Promise<unknown>) => {
    setBusy(true);
    setError('');
    setSaved(false);
    try {
      await run();
      return true;
    } catch (e) {
      setError(errorOf(e));
      return false;
    } finally {
      await load();
      setBusy(false);
    }
  };

  if (!r || !notes) {
    return <SectionCard title="Build plan" icon="list-check-2">{error ? <div className="alert alert-danger py-1 px-2 small mb-0" role="alert">{error}</div> : <span className="small text-muted">Loading...</span>}</SectionCard>;
  }
  const head = planHeadline(r);
  const flags = r.plan?.flags || [];
  const held = Boolean(sha) && r.plan?.status !== 'approved' && !r.running;
  const gap = flags.some((f) => f.code === 'not_publishable');
  const ready = held && !gap && flags.every((f) => checked.has(f.code));
  const unfinished = notes.decisions.some((d) => !d.question.trim() || !d.answer.trim());
  const canWrite = r.project && !r.running && !r.storiesOnBoard;

  return (
    <SectionCard title="Build plan" icon="list-check-2">
      <div data-testid="client-plan-card">
        <div className="d-flex flex-wrap gap-2 align-items-center mb-3">
          <StatusBadge label={head.badge} tone={head.tone} />
          <span className="small">{head.say}</span>
        </div>
        {error ? <div className="alert alert-danger py-1 px-2 small" role="alert">{error}</div> : null}
        {held ? <PlanFlags flags={flags} checked={checked} onCheck={(code, on) => setChecked((s) => { const n = new Set(s); if (on) n.add(code); else n.delete(code); return n; })}
          onAnswer={(question) => { setSaved(false); setNotes({ ...notes, decisions: [...notes.decisions, { question: question.slice(0, 500), answer: '' }] }); }} /> : null}
        {r.outline ? <PlanOutline outline={r.outline} /> : null}
        <PlanSources sources={r.plan?.sources || []} />
        {canWrite ? <PlanNotesEditor value={notes} busy={busy} saved={saved} onChange={(n) => { setSaved(false); setNotes(n); }}
          onSave={async () => { if (await act(() => api.put(`${base}/notes`, notes))) setSaved(true); }} /> : null}
        {canWrite || held ? (
          <div className="d-flex flex-wrap gap-2 align-items-center mb-3">
            {held ? <button type="button" className="btn btn-sm btn-primary" disabled={busy || !ready} onClick={() => act(() => api.post(`${base}/approve`, { expectedSha: sha, acknowledgeFlags: flags.map((f) => f.code) }))}>Approve and load tasks</button> : null}
            {canWrite ? <button type="button" className="btn btn-sm btn-outline-primary" disabled={busy || unfinished} onClick={() => act(async () => {
              if (JSON.stringify(notes) !== JSON.stringify(r.notes)) await api.put(`${base}/notes`, notes); // what is on screen is what the plan uses
              await api.post(`${base}/generate`, {});
            })}>{r.plan ? 'Build the plan again' : 'Write the plan now'}</button> : null}
            {held && !ready ? <span className="small text-muted">{gap ? 'This plan has a gap. Build it again.' : 'Tick each point above to approve.'}</span> : null}
          </div>
        ) : null}
        {r.pages ? <PlanPages pages={r.pages} busy={busy} onRebuild={() => act(() => api.post(`${base}/rebuild-pages`, {}))} /> : null}
      </div>
    </SectionCard>
  );
}
