import React, { useCallback, useEffect, useState } from 'react';
import api from '../../../utils/api';
import { SectionCard, StatusBadge } from '../../../components/admin/shell';
import { errorOf } from './clientTypes';

/**
 * EP1.6 staff side of client meetings: each meeting's recap (summary, decisions, actions, recording link).
 * Paste notes and "Draft with AI" fills the form (nothing is saved until Save); Save keeps it as a draft;
 * Publish shows it to the client (M0 Q4: the AI drafts, a person publishes). Editing a published recap
 * returns it to draft until published again.
 */
export interface Recap { recordingUrl?: string | null; summary?: string | null; decisions: string[]; actions: Array<{ text: string; owner?: string | null; dueOn?: string | null }> }
export interface StaffMeeting { id: string; startsAt: string; status: string; link: string | null; recap: Recap | null; recapStatus: string }

const when = (iso: string) => new Date(iso).toLocaleString('en-US', { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' });
const TONE: Record<string, 'success' | 'warning' | 'neutral'> = { published: 'success', draft: 'warning', none: 'neutral' };

/** Actions as one line each: "what | owner | YYYY-MM-DD" (owner and date optional). */
export const actionsToText = (a: Recap['actions']) => a.map((x) => [x.text, x.owner || '', x.dueOn || ''].join(' | ').replace(/( \| )+$/, '')).join('\n');
export const textToActions = (t: string): Recap['actions'] => t.split('\n').map((l) => l.split('|').map((p) => p.trim())).filter((p) => p[0])
  .map(([text, owner, dueOn]) => ({ text, owner: owner || null, dueOn: dueOn || null }));

function RecapEditor({ base, m, onSaved }: { base: string; m: StaffMeeting; onSaved: () => void }): React.ReactElement {
  const r = m.recap || { decisions: [], actions: [] };
  const [summary, setSummary] = useState(r.summary || '');
  const [decisions, setDecisions] = useState(r.decisions.join('\n'));
  const [actions, setActions] = useState(actionsToText(r.actions));
  const [recordingUrl, setRecordingUrl] = useState(r.recordingUrl || '');
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const run = async (fn: () => Promise<void>) => { setBusy(true); setNote(''); try { await fn(); } catch (e) { setNote(errorOf(e)); } finally { setBusy(false); } };
  const draft = () => run(async () => {
    const { data } = await api.post(`${base}/${m.id}/recap/draft`, { notes });
    if (data.aiFailed) { setNote('The AI could not draft this one. Write it below.'); return; }
    setSummary(data.recap.summary || ''); setDecisions((data.recap.decisions || []).join('\n')); setActions(actionsToText(data.recap.actions || [])); setRecordingUrl(data.recap.recordingUrl || '');
  });
  const save = () => run(async () => {
    await api.put(`${base}/${m.id}/recap`, { summary: summary.trim() || null, decisions: decisions.split('\n').map((d) => d.trim()).filter(Boolean), actions: textToActions(actions), recordingUrl: recordingUrl.trim() || null });
    onSaved();
  });
  return (
    <div className="mt-2" data-testid="recap-editor">
      <textarea className="form-control form-control-sm mb-2" rows={3} placeholder="Paste meeting notes, then Draft with AI" aria-label="Meeting notes" value={notes} onChange={(e) => setNotes(e.target.value)} />
      <button type="button" className="btn btn-outline-primary btn-sm mb-3" disabled={busy || !notes.trim()} onClick={draft}>Draft with AI</button>
      <textarea className="form-control form-control-sm mb-2" rows={3} placeholder="Summary" aria-label="Summary" value={summary} onChange={(e) => setSummary(e.target.value)} />
      <textarea className="form-control form-control-sm mb-2" rows={3} placeholder="Decisions, one per line" aria-label="Decisions" value={decisions} onChange={(e) => setDecisions(e.target.value)} />
      <textarea className="form-control form-control-sm mb-2" rows={3} placeholder="Actions, one per line: what | owner | YYYY-MM-DD" aria-label="Actions" value={actions} onChange={(e) => setActions(e.target.value)} />
      <input className="form-control form-control-sm mb-2" placeholder="Recording link (https://...)" aria-label="Recording link" value={recordingUrl} onChange={(e) => setRecordingUrl(e.target.value)} />
      {note ? <div className="alert alert-warning py-1 px-2 small" role="alert">{note}</div> : null}
      <button type="button" className="btn btn-primary btn-sm" disabled={busy} onClick={save}>Save draft</button>
    </div>
  );
}

function MeetingRow({ base, m, reload }: { base: string; m: StaffMeeting; reload: () => void }): React.ReactElement {
  const [open, setOpen] = useState(false);
  const [error, setError] = useState('');
  const publish = async (published: boolean) => { setError(''); try { await api.put(`${base}/${m.id}/recap/published`, { published }); reload(); } catch (e) { setError(errorOf(e)); } };
  return (
    <li className="mb-3" data-testid="meeting-row">
      <div className="d-flex flex-wrap gap-2 align-items-center">
        <span className="fw-semibold">{when(m.startsAt)}</span>
        {m.status === 'cancelled' ? <StatusBadge label="Moved" tone="neutral" /> : null}
        <StatusBadge label={`Recap: ${m.recapStatus === 'none' ? 'not written' : m.recapStatus}`} tone={TONE[m.recapStatus] || 'neutral'} />
        <button type="button" className="btn btn-link btn-sm p-0" onClick={() => setOpen(!open)}>{open ? 'Close' : 'Write the recap'}</button>
        {m.recap && m.recapStatus !== 'published' ? <button type="button" className="btn btn-success btn-sm" onClick={() => publish(true)}>Publish to the client</button> : null}
        {m.recapStatus === 'published' ? <button type="button" className="btn btn-outline-secondary btn-sm" onClick={() => publish(false)}>Unpublish</button> : null}
      </div>
      {error ? <div className="alert alert-danger py-1 px-2 small mt-1" role="alert">{error}</div> : null}
      {open ? <RecapEditor base={base} m={m} onSaved={() => { setOpen(false); reload(); }} /> : null}
    </li>
  );
}

export default function StaffMeetingsPanel({ clientId }: { clientId: string }): React.ReactElement {
  const base = `/api/admin/enterprise-clients/${clientId}/portal/meetings`;
  const [items, setItems] = useState<StaffMeeting[] | null>(null);
  const [error, setError] = useState('');
  const load = useCallback(async () => { try { setItems((await api.get(base)).data.meetings); } catch (e) { setError(errorOf(e)); } }, [base]);
  useEffect(() => { load(); }, [load]);
  return (
    <SectionCard title="Client meetings and recaps" icon="calendar-check-line">
      {error ? <div className="alert alert-danger py-1 px-2 small" role="alert">{error}</div> : null}
      {items && items.length ? <ul className="list-unstyled mb-0">{items.map((m) => <MeetingRow key={m.id} base={base} m={m} reload={load} />)}</ul>
        : items ? <p className="small text-muted mb-0" data-testid="meetings-empty">No meetings booked through the portal yet.</p> : null}
    </SectionCard>
  );
}
