import React, { useState } from 'react';
import { card, h2, muted, pillBtn, inputStyle } from '../../portal/company/companyUi';
import type { DiscoverySection } from '../../../services/clientDiscoveryApi';
import { useSectionAutosave, type SaveState } from './useSectionAutosave';
import { fmtTime } from './clientPortalFormat';

/** EP2.1 pieces of the Discovery screen: one summary card per section, and the editor for the chosen one. */
const bar: React.CSSProperties = { height: 6, borderRadius: 'var(--radius-pill)', background: 'var(--border-subtle)', overflow: 'hidden', marginTop: 'var(--space-2)' };
const pill = (tone: 'ok' | 'info' | 'warn'): React.CSSProperties => ({
  fontSize: 'var(--fs-caption, 12px)', fontWeight: 700, padding: '2px 10px', borderRadius: 'var(--radius-pill)', whiteSpace: 'nowrap',
  background: tone === 'ok' ? 'var(--green-50, #E9F6EE)' : tone === 'info' ? 'var(--blue-50, #EAF2F6)' : 'var(--amber-50, #FFF6DF)',
  color: tone === 'ok' ? 'var(--green-700, #2F8F4E)' : tone === 'info' ? 'var(--blue-700, #2B6A86)' : 'var(--amber-700, #8A5A00)',
});

export function sectionStatus(s: Pick<DiscoverySection, 'answered' | 'total'>): { label: string; tone: 'ok' | 'info' | 'warn' } {
  if (s.total > 0 && s.answered >= s.total) return { label: 'Done', tone: 'ok' };
  if (s.answered > 0) return { label: 'In progress', tone: 'info' };
  return { label: `${s.total} open`, tone: 'warn' };
}

export function SectionCard({ s, selected, onPick }: { s: DiscoverySection; selected: boolean; onPick: () => void }): React.ReactElement {
  const st = sectionStatus(s);
  const pct = s.total ? Math.round((s.answered / s.total) * 100) : 0;
  return (
    <button type="button" onClick={onPick} aria-pressed={selected} data-testid="discovery-section-card"
      // The whole border in one value: a separate borderColor that React later clears would leave the border black.
      style={{ ...card, textAlign: 'left', cursor: 'pointer', font: 'inherit', width: '100%', boxSizing: 'border-box', minWidth: 0, overflowWrap: 'break-word', display: 'flex', flexDirection: 'column', justifyContent: 'flex-start', gap: 'var(--space-1)', border: `var(--border-1) solid ${selected ? 'var(--brand-accent)' : 'var(--border-subtle)'}` }}>
      <span style={{ display: 'flex', justifyContent: 'space-between', gap: 'var(--space-2)', alignItems: 'baseline' }}><b>{s.title}</b><span style={pill(st.tone)}>{st.label}</span></span>
      <span style={{ ...muted, display: 'block' }}>{s.assignee ? s.assignee.name : 'Not handed to anyone yet'} · {s.answered} of {s.total}</span>
      <span style={{ ...bar, display: 'block' }} aria-hidden="true"><i style={{ display: 'block', height: '100%', width: `${pct}%`, background: 'var(--brand-accent)' }} /></span>
    </button>
  );
}

const SAVE_WORD: Record<SaveState, (at: string | null) => string> = {
  idle: () => 'Answers save automatically as you type.',
  unsaved: () => 'Saving soon...',
  saving: () => 'Saving...',
  saved: (at) => (at ? `Saved at ${fmtTime(at)}` : 'Saved'),
  error: () => 'Not saved yet. Check your connection; it will try again when you keep typing.',
  refused: () => 'Not saved: this section was handed on or closed. Refresh the page to see the latest.',
};

function HandTo({ s, people, onHand }: { s: DiscoverySection; people: Array<{ enrollmentId: string; name: string }>; onHand: (to: string | null) => Promise<void> }): React.ReactElement {
  const [to, setTo] = useState(s.assignee?.enrollmentId ?? '');
  const [note, setNote] = useState('');
  const send = async () => {
    setNote('');
    try { await onHand(to || null); setNote(to ? 'Handed on.' : 'Now with nobody.'); } catch { setNote('That did not go through. Please try again.'); }
  };
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 'var(--space-2)', alignItems: 'center', flex: '1 1 260px', minWidth: 0, justifyContent: 'flex-end' }} data-testid="hand-to">
      {/* A select is as wide as its longest name; cap it so a long name never pushes a phone screen sideways. */}
      <select style={{ ...inputStyle, flex: '1 1 200px', minWidth: 0, maxWidth: '100%' }} aria-label="Hand this section to" value={to} onChange={(e) => setTo(e.target.value)}>
        <option value="">Nobody yet</option>{people.map((p) => <option key={p.enrollmentId} value={p.enrollmentId}>{p.name}</option>)}
      </select>
      <button type="button" style={{ ...pillBtn, minHeight: 44 }} onClick={send} disabled={to === (s.assignee?.enrollmentId ?? '')}>Hand to someone else</button>
      {note ? <span role="status" style={muted}>{note}</span> : null}
    </div>
  );
}

/**
 * The text lives in the screen's data, not in this editor (EP2.1 verifier): every keystroke updates the screen via onEdit,
 * so switching to another section and back shows what was typed, and the card's count moves as you answer.
 */
export function SectionEditor({ s, people, onHand, onEdit }: {
  s: DiscoverySection; people: Array<{ enrollmentId: string; name: string }>; onHand: (to: string | null) => Promise<void>; onEdit: (questionId: string, text: string) => void;
}): React.ReactElement {
  const { change, flush, state, savedAt } = useSectionAutosave(s.id);
  return (
    <section style={card} data-testid="discovery-editor">
      <h2 style={{ ...h2, marginBottom: 'var(--space-4)' }}>{s.title}</h2>
      {!s.canEdit ? <p style={{ ...muted, marginBottom: 'var(--space-4)' }} data-testid="read-only-note">{s.assignee ? `${s.assignee.name} is answering this section.` : 'You can read this section.'} Only they or an admin can change the answers.</p> : null}
      <ol style={{ margin: 0, paddingLeft: 'var(--space-5)', display: 'grid', gap: 'var(--space-5)' }}>
        {s.questions.map((q) => (
          <li key={q.id}>
            <label htmlFor={`q-${s.id}-${q.id}`} style={{ fontWeight: 700, display: 'block' }}>{q.text}</label>
            {s.canEdit ? (
              <textarea id={`q-${s.id}-${q.id}`} data-testid="answer" value={q.answer} maxLength={10000} placeholder="Type your answer. It saves automatically."
                onChange={(e) => { onEdit(q.id, e.target.value); change(q.id, e.target.value); }} onBlur={flush}
                style={{ ...inputStyle, width: '100%', minHeight: 88, marginTop: 'var(--space-2)', boxSizing: 'border-box' }} />
            ) : <p id={`q-${s.id}-${q.id}`} style={{ ...muted, marginTop: 'var(--space-2)', whiteSpace: 'pre-wrap' }}>{q.answer || 'Not answered yet.'}</p>}
          </li>
        ))}
      </ol>
      <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', gap: 'var(--space-3)', alignItems: 'center', marginTop: 'var(--space-5)' }}>
        {s.canEdit ? <span role="status" aria-live="polite" style={muted} data-testid="save-state">{SAVE_WORD[state](savedAt)}</span> : <span />}
        {s.canEdit ? <HandTo s={s} people={people} onHand={onHand} /> : null}
      </div>
    </section>
  );
}
