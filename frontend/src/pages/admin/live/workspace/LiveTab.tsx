import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useToast } from '../../../../components/ui/ToastProvider';
import { getLiveStatus, markMoment, type LiveStatus, type Moment, type MomentKind } from '../../../../services/weeklyLiveLiveApi';
import LiveQuestions from './LiveQuestions';

/**
 * The workspace's Live tab (WL5.3): the room while the class is on. Tiles (checked in, the slide on screen,
 * questions waiting, recording), the questions with one-click answers, mark a moment for the clips, and the
 * stream essentials (room link to copy, who checked in early, the room's pulse, the next slide).
 *
 * It polls the status every 3 seconds while this tab is open and the browser tab is visible. A failed poll
 * keeps the last numbers on screen, says so, and the next poll tries again. Recording state is shown as
 * "check Zoom": Zoom reports recordings only after the class, and this page never guesses.
 */
export const POLL_MS = 3000;
const MARKS: { kind: MomentKind; label: string; note?: string }[] = [
  { kind: 'quote', label: 'Great line' }, { kind: 'clip', label: 'Funny', note: 'Funny' }, { kind: 'demo', label: 'Demo works' },
];
const KIND: Record<MomentKind, string> = { quote: 'Great line', clip: 'Clip', demo: 'Demo works', question: 'Question', note: 'Note' };
const clock = (iso: string) => new Date(iso).toLocaleTimeString('en-US', { timeZone: 'America/Chicago', hour: 'numeric', minute: '2-digit', second: '2-digit' });

function MomentRow({ m }: { m: Moment }): React.ReactElement {
  const where = m.slideIndex === null ? '' : ` · slide ${m.slideIndex + 1}${m.slideTitle ? `, ${m.slideTitle}` : ''}`;
  return <li><span className="clw-state clw-done">{clock(m.at)}</span><span>{KIND[m.kind]}{m.note && m.note !== KIND[m.kind] ? `: ${m.note}` : ''}{where}<span className="clw-detail">{m.by === 'presenter window' ? 'From the presenter window (M)' : 'From the Live tab'}</span></span></li>;
}

export default function LiveTab({ sessionId }: { sessionId: string }): React.ReactElement {
  const { showToast } = useToast();
  const [status, setStatus] = useState<LiveStatus | null>(null);
  const [failed, setFailed] = useState(false);
  const [marking, setMarking] = useState<MomentKind | null>(null);
  const [note, setNote] = useState('');
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const load = useCallback(async () => {
    try { setStatus(await getLiveStatus(sessionId)); setFailed(false); } catch { setFailed(true); }
  }, [sessionId]);
  useEffect(() => {
    let stopped = false;
    const tick = async () => {
      if (typeof document === 'undefined' || !document.hidden) await load();
      if (!stopped) timer.current = setTimeout(tick, POLL_MS);
    };
    void tick();
    return () => { stopped = true; if (timer.current) clearTimeout(timer.current); };
  }, [load]);

  const mark = async (kind: MomentKind, text?: string) => {
    setMarking(kind);
    try {
      const r = await markMoment(sessionId, kind, text);
      showToast(r.deduped ? 'Already marked a second ago' : 'Moment saved', 'success');
      if (kind === 'note') setNote('');
      void load();
    } catch { showToast('The moment was not saved. Tap again.', 'error'); }
    setMarking(null);
  };
  const copyLink = async (link: string) => {
    try { await navigator.clipboard.writeText(link); showToast('Room link copied', 'success'); } catch { showToast(`Copy it by hand: ${link}`, 'error'); }
  };

  if (!status) {
    return <section className="cls-card" data-testid="lv-loading">{failed ? <p className="cls-note cls-note-error" role="alert">The live room could not be loaded. Trying again every few seconds.</p> : <p className="cls-empty">Loading the live room.</p>}</section>;
  }
  const s = status;
  const pill = s.state === 'live' ? `● LIVE${s.slide ? ` · slide ${s.slide.number} of ${s.slides || '?'}` : ''}` : s.state === 'paused' ? 'Paused: the deck has not moved in 10 minutes' : 'Not started: open Present on the Session tab to go live';
  const waitingFor = s.escalations.length + s.questions.length;

  return (
    <div data-testid="lv-tab">
      <p className={`clw-pill clw-pill-${s.state}`} data-testid="lv-pill">{pill}</p>
      {failed && <p className="cls-note cls-note-error" role="alert">The last update failed. These numbers may be a few seconds old; trying again.</p>}
      <div className="clw-kpis">
        <div className="clw-kpi" data-testid="lv-in"><b>{s.checkedIn}</b><span>checked in</span></div>
        <div className="clw-kpi"><b>{s.slide ? `${s.slide.number} / ${s.slides || '?'}` : '-'}</b><span>{s.slide ? s.slide.title : 'no slide yet'}</span></div>
        <div className={`clw-kpi${waitingFor ? ' clw-kpi-ask' : ''}`}><b>{waitingFor}</b><span>questions for you</span></div>
        <div className="clw-kpi" title={s.recording.reason}><b>Check Zoom</b><span>recording</span></div>
      </div>
      <div className="clw-row3">
        <LiveQuestions sessionId={sessionId} status={s} onAnswered={() => { void load(); }} />
        <section className="cls-card" aria-labelledby="lv-m-h" data-testid="lv-moments">
          <h2 className="cls-card-title" id="lv-m-h">Mark a moment for Piyush</h2>
          <p className="cls-sub">Saves the time and the slide, so the clips come with exact timestamps. In the presenter window, press M.</p>
          <div className="clw-actions">
            {MARKS.map((x) => <button key={x.kind} type="button" className={`cls-btn${x.kind === 'quote' ? ' cls-btn-primary' : ''}`} disabled={marking !== null} onClick={() => mark(x.kind, x.note)}>{x.label}</button>)}
          </div>
          <div className="clw-answer">
            <input className="cls-input" aria-label="A note for the clips" placeholder="Or type a note" maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />
            <button type="button" className="cls-btn" disabled={marking !== null || !note.trim()} onClick={() => mark('note', note.trim())}>Save note</button>
          </div>
          {s.moments.length ? <ul className="clw-check" aria-label="Moments marked, newest first">{s.moments.map((m) => <MomentRow key={m.id} m={m} />)}</ul> : <p className="cls-empty">No moments yet.</p>}
        </section>
        <section className="cls-card" aria-labelledby="lv-s-h" data-testid="lv-essentials">
          <h2 className="cls-card-title" id="lv-s-h">Stream essentials</h2>
          <ul className="clw-check">
            <li><span className={`clw-state ${s.session.meetingLink ? 'clw-done' : 'clw-todo'}`}>Room</span><span>{s.session.meetingLink ? <>Paste in the Zoom chat if anyone asks. <button type="button" className="cls-btn cls-btn-ghost" onClick={() => copyLink(s.session.meetingLink as string)}>Copy room link</button></> : 'No Zoom link on this class. Add it with Edit on the Session tab.'}</span></li>
            <li><span className="clw-state clw-manual">Waiting</span><span>{s.waiting} checked in before class.<span className="clw-detail">Admit people from the Zoom waiting room in Zoom itself.</span></span></li>
            <li><span className={`clw-state ${s.pulse.stuck ? 'clw-todo' : 'clw-done'}`}>Pulse</span><span>{s.pulse.stuck} stuck · {s.pulse.building} building · {s.pulse.finished} finished · {s.pulse.here} here</span></li>
            <li><span className="clw-state clw-manual">Next</span><span>{s.slide?.nextTitle || 'Shown once the deck is running.'}</span></li>
            {s.slide?.follow && <li><span className="clw-state clw-manual">Phones</span><span>{s.slide.follow}</span></li>}
          </ul>
        </section>
      </div>
    </div>
  );
}
