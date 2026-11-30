import React, { useCallback, useEffect, useState } from 'react';
import { muted, pillBtn } from '../../portal/company/companyUi';
import { getMeetingSlots, bookMeeting, type MeetingSlots } from '../../../services/clientPortalApi';
import { fmtDay, fmtTime } from './clientPortalFormat';

/**
 * EP1.6 pick a 30-minute time and confirm. Times show in the viewer's own zone. If the time was just taken the
 * list reloads; if the calendar is not answering the page says so. One confirm at a time (the server also allows
 * only one booking per company at a time).
 */
const timeBtn = (on: boolean): React.CSSProperties => ({
  minHeight: 44, padding: '0 var(--space-3)', borderRadius: 'var(--radius-pill)', cursor: 'pointer', fontWeight: 700, fontSize: 'var(--fs-body-sm)',
  border: `var(--border-1) solid ${on ? 'var(--brand-accent)' : 'var(--border-default)'}`, background: on ? 'var(--brand-accent)' : 'transparent', color: on ? '#fff' : 'var(--text-link)',
});

const reasonOf = (e: unknown): { text: string; reload: boolean } => {
  const r = (e as { response?: { status?: number; data?: { error?: string; code?: string } } })?.response;
  if (r?.data?.code === 'slot_taken') return { text: 'That time was just taken. Pick another.', reload: true };
  return { text: r?.data?.error || 'That did not go through. Please try again.', reload: false };
};

export default function SlotPicker({ moveFromId, onDone, onCancel }: { moveFromId?: string; onDone: () => void; onCancel: () => void }): React.ReactElement {
  const [slots, setSlots] = useState<MeetingSlots | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const load = useCallback(() => {
    getMeetingSlots().then(setSlots).catch((e) => setNote(reasonOf(e).text));
  }, []);
  useEffect(() => { load(); }, [load]);

  const confirm = async () => {
    if (!picked) return;
    setBusy(true); setNote('');
    try { await bookMeeting(picked, moveFromId); onDone(); } catch (e) { const r = reasonOf(e); setNote(r.text); if (r.reload) { setPicked(null); load(); } } finally { setBusy(false); }
  };

  return (
    <div data-testid="slot-picker" style={{ display: 'grid', gap: 'var(--space-3)', marginTop: 'var(--space-3)' }}>
      {note ? <p role="alert" style={{ ...muted, color: 'var(--color-danger, #B42318)' }}>{note}</p> : null}
      {!slots ? (note ? null : <p style={muted} aria-busy="true">Finding open times...</p>) : slots.dates.length === 0 ? <p style={muted}>No open times in the next three weeks. Your Colaberry team will reach out.</p> : (
        slots.dates.slice(0, 7).map((d) => (
          <div key={d.date}>
            <div style={{ fontWeight: 700, color: 'var(--text-strong)', marginBottom: 'var(--space-2)' }}>{fmtDay(d.date)}</div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 'var(--space-2)' }}>
              {d.slots.map((s) => <button key={s.start} type="button" style={timeBtn(picked === s.start)} aria-pressed={picked === s.start} onClick={() => setPicked(s.start)}>{fmtTime(s.start)}</button>)}
            </div>
          </div>
        ))
      )}
      <div style={{ display: 'flex', gap: 'var(--space-3)', flexWrap: 'wrap' }}>
        <button type="button" style={{ ...pillBtn, minHeight: 44 }} disabled={!picked || busy} onClick={confirm}>{busy ? 'Booking...' : moveFromId ? 'Move to this time' : 'Book this time'}</button>
        <button type="button" style={{ ...pillBtn, minHeight: 44, background: 'transparent', color: 'var(--text-link)', border: 'var(--border-1) solid var(--border-default)' }} onClick={onCancel}>Cancel</button>
      </div>
    </div>
  );
}
