import React, { useCallback, useEffect, useState } from 'react';
import ClassKitModal from '../../../../components/admin/ClassKitModal';
import AttendanceModal from '../../../../components/admin/session/AttendanceModal';
import { downloadTeachingGuide, openKitDeck } from '../../../../components/admin/session/classKitActions';
import SessionFormModal, { sessionFormFrom, type SessionForm } from '../../../../components/admin/session/SessionFormModal';
import { useToast } from '../../../../components/ui/ToastProvider';
import api from '../../../../utils/api';
import { getCohortSessions, setProofReady, type CohortEnrollment, type CohortSession, type Workspace } from '../../../../services/weeklyLiveWorkspaceApi';
import { liveSaveNotice, type LiveSaveResponse } from '../liveSaveNotice';
import HandoffStatusCard from './HandoffStatusCard';
import PrepCards from './PrepCards';

/**
 * The workspace's Session tab (WL4.3): the before-air checklist, the cohort's sessions table with this
 * class highlighted and the Accelerator's own actions (Present, Rehearse, guide, QR, Edit, Attendance),
 * the deck and Jackie's brief, and the storyline with a presenter preview of any slide.
 */
interface Props { ws: Workspace; onChanged: () => void }

export default function SessionTab({ ws, onChanged }: Props): React.ReactElement {
  const { showToast } = useToast();
  const toast = useCallback((m: string, t: 'success' | 'error') => showToast(m, t), [showToast]);
  const [rows, setRows] = useState<CohortSession[] | null>(null);
  const [rowsFailed, setRowsFailed] = useState(false);
  const [enrollments, setEnrollments] = useState<CohortEnrollment[]>([]);
  const [kitFor, setKitFor] = useState<string | null>(null);
  const [attendanceFor, setAttendanceFor] = useState<CohortSession | null>(null);
  const [editing, setEditing] = useState<CohortSession | null>(null);
  const [form, setForm] = useState<SessionForm | null>(null);
  const [slide, setSlide] = useState(0);
  const [marking, setMarking] = useState(false);

  const loadRows = useCallback(async () => {
    // A failed load says so and keeps this class's own actions, rather than showing an empty table.
    try { const d = await getCohortSessions(ws.session.cohortId); setRows(d.sessions); setEnrollments(d.enrollments); setRowsFailed(false); } catch { setRowsFailed(true); setRows([]); }
  }, [ws.session.cohortId]);
  useEffect(() => { void loadRows(); }, [loadRows]);

  const saveEdit = async () => {
    if (!editing || !form) return;
    try {
      const res = await api.patch<LiveSaveResponse>(`/api/admin/accelerator/sessions/${editing.id}`, form);
      const notice = liveSaveNotice(res.data, 'Session updated');
      showToast(notice.message, notice.tone, notice.durationMs);
      setEditing(null); setForm(null); void loadRows(); onChanged();
    } catch { showToast('Failed to update session', 'error'); }
  };

  const proof = ws.checklist.find((c) => c.key === 'proof');
  const markProof = async (ready: boolean) => {
    setMarking(true);
    try { await setProofReady(ws.session.id, ready); onChanged(); } catch { showToast('Could not save that. Try again.', 'error'); }
    setMarking(false);
  };
  const slides = ws.deck.slides;
  const cur = slides[Math.min(slide, Math.max(0, slides.length - 1))];
  const total = slides.reduce((n, s) => n + s.min, 0) || 1;

  return (
    <div className="cls-grid" data-testid="ws-session">
      <div>
        <section className="cls-card" aria-labelledby="ws-sessions-h">
          <h2 className="cls-card-title" id="ws-sessions-h">{ws.session.cohortName || 'Cohort'} sessions</h2>
          {rowsFailed && (
            <div data-testid="ws-sessions-failed">
              <p className="cls-note cls-note-error" role="alert">The cohort's sessions could not be loaded. Present and the QR still work; reload to edit the class or take attendance.</p>
              <div className="clw-actions">
                <button type="button" className="cls-btn cls-btn-primary" onClick={() => openKitDeck(ws.session.id, 'live', toast)}>Present</button>
                <button type="button" className="cls-btn" onClick={() => openKitDeck(ws.session.id, 'rehearse', toast)}>Rehearse</button>
                <button type="button" className="cls-btn" onClick={() => downloadTeachingGuide(ws.session.id, ws.session.title, toast)}>Guide</button>
                <button type="button" className="cls-btn" onClick={() => setKitFor(ws.session.id)}>QR</button>
              </div>
            </div>
          )}
          {rowsFailed ? null : rows === null ? <p className="cls-sub">Loading the sessions…</p> : (
            <table className="clw-table" data-testid="ws-sessions">
              <thead><tr><th>#</th><th>Title</th><th>Date</th><th>Time</th><th>Status</th><th>Actions</th></tr></thead>
              <tbody>
                {(rows.length ? rows : []).map((r) => {
                  const mine = r.id === ws.session.id;
                  return (
                    <tr key={r.id} className={mine ? 'clw-this' : undefined} aria-current={mine ? 'true' : undefined}>
                      <td>{r.session_number}</td><td>{r.title}</td><td>{r.session_date}</td><td>{r.start_time.slice(0, 5)}</td><td>{r.status}</td>
                      <td>{mine && (
                        <div className="clw-actions">
                          <button type="button" className="cls-btn cls-btn-primary" onClick={() => openKitDeck(r.id, 'live', toast)}>Present</button>
                          <button type="button" className="cls-btn" onClick={() => openKitDeck(r.id, 'rehearse', toast)}>Rehearse</button>
                          <button type="button" className="cls-btn" onClick={() => downloadTeachingGuide(r.id, r.title, toast)}>Guide</button>
                          <button type="button" className="cls-btn" onClick={() => setKitFor(r.id)}>QR</button>
                          <button type="button" className="cls-btn" onClick={() => { setEditing(r); setForm(sessionFormFrom(r)); }}>Edit</button>
                          <button type="button" className="cls-btn" onClick={() => setAttendanceFor(r)}>Attendance</button>
                        </div>
                      )}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
          <p className="cls-sub" style={{ marginTop: 10 }}>
            <a className="cls-link" href={`/admin/accelerator?tab=sessions&cohort=${encodeURIComponent(ws.session.cohortId)}`} target="_blank" rel="noopener noreferrer">Open in Accelerator</a>
          </p>
        </section>

        {ws.plan?.origin === 'created' && <PrepCards planId={ws.plan.id} deckSaved={ws.deck.saved} onChanged={onChanged} />}

        <section className="cls-card" aria-labelledby="ws-story-h">
          <h2 className="cls-card-title" id="ws-story-h">Storyline</h2>
          {!slides.length ? <p className="cls-sub">{ws.deck.saved ? 'This deck has no slide notes Studio can read.' : 'No deck saved on this class yet.'}</p> : (
            <>
              <div className="clw-story" role="group" aria-label="Run of show, by minutes">
                {slides.map((s, k) => (
                  <button key={k} type="button" aria-label={`Slide ${k + 1}: ${s.title}, ${s.min} minutes`} aria-current={k === slide ? 'true' : undefined}
                    className={s.prompt ? 'clw-hands' : s.vote ? 'clw-vote' : undefined} style={{ width: `${(s.min / total) * 100}%` }} onClick={() => setSlide(k)} />
                ))}
              </div>
              <div className="clw-strip">
                <ul className="clw-slides" data-testid="ws-slides">
                  {slides.map((s, k) => (
                    <li key={k}><button type="button" aria-current={k === slide ? 'true' : undefined} onClick={() => setSlide(k)}>
                      <span className="clw-num">{k + 1}</span><span>{s.title}<span className="clw-detail">{s.min} min{s.prompt ? ' · hands-on' : ''}{s.vote ? ' · vote' : ''}</span></span>
                    </button></li>
                  ))}
                </ul>
                {cur && (
                  <div className="clw-preview" data-testid="ws-preview" aria-live="polite">
                    <h3>{slide + 1}. {cur.title}</h3>
                    {cur.do && <><div className="clw-pv-lab">Do</div><p>{cur.do}</p></>}
                    {cur.say.length > 0 && <><div className="clw-pv-lab">Say these</div><ul>{cur.say.map((x, i) => <li key={i}>{x}</li>)}</ul></>}
                    {cur.read && <><div className="clw-pv-lab">Read out loud</div><p>{cur.read}</p></>}
                    {cur.clip && <><div className="clw-pv-lab">Clip line for Piyush</div><p className="clw-pv-clip">{cur.clip}</p></>}
                    {cur.prompt && <><div className="clw-pv-lab">Prompt on their screens</div><p>{cur.prompt}</p></>}
                    <div className="clw-pv-lab">Their screen says</div><p>{cur.follow}</p>
                  </div>
                )}
              </div>
            </>
          )}
        </section>
      </div>

      <aside className="cls-card cls-summary" aria-labelledby="ws-check-h">
        <h2 className="cls-card-title" id="ws-check-h">Before air</h2>
        <ul className="clw-check" data-testid="ws-checklist">
          {ws.checklist.map((c) => (
            <li key={c.key} data-state={c.state}>
              <span className={`clw-state clw-${c.state}`}>{c.state === 'done' ? 'Done' : c.state === 'todo' ? 'To do' : 'Not needed'}</span>
              <span>{c.label}<span className="clw-detail">{c.detail}</span></span>
            </li>
          ))}
        </ul>
        {proof && (
          <button type="button" className="cls-btn" style={{ marginTop: 12 }} disabled={marking} onClick={() => markProof(proof.state !== 'done')}>
            {proof.state === 'done' ? 'Unmark proof' : 'Mark proof ready'}
          </button>
        )}
        <HandoffStatusCard sessionId={ws.session.id} />
      </aside>

      {kitFor && <ClassKitModal sessionId={kitFor} onClose={() => setKitFor(null)} />}
      {attendanceFor && <AttendanceModal sessionId={attendanceFor.id} sessionTitle={attendanceFor.title} enrollments={enrollments} onClose={() => setAttendanceFor(null)} />}
      {editing && form && <SessionFormModal editing form={form} onChange={setForm} onSubmit={saveEdit} onClose={() => { setEditing(null); setForm(null); }} />}
    </div>
  );
}
