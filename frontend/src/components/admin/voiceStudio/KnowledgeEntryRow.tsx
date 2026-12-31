import React from 'react';
import type { KnowledgeEntry } from '../../../services/voiceStudioApi';

/** One approved (or retired) knowledge answer: title and answer on one compact row, with Edit and Retire. */
export type Editing = { id: string; title: string; content: string } | null;

export default function KnowledgeEntryRow({ en, editing, setEditing, busy, onSave, onStatus }: {
  en: KnowledgeEntry; editing: Editing; setEditing: (e: Editing) => void; busy: boolean;
  onSave: (en: KnowledgeEntry) => void; onStatus: (en: KnowledgeEntry, status: 'active' | 'retired') => void;
}): React.ReactElement {
  const mine = editing?.id === en.id ? editing : null;
  return (
    <li className="border-bottom py-1">
      {mine ? (
        <div className="mt-1">
          <label className="form-label small" htmlFor={`kb-edit-title-${en.id}`}>Question or topic</label>
          <input id={`kb-edit-title-${en.id}`} className="form-control form-control-sm mb-1" minLength={3} maxLength={200} value={mine.title} onChange={(e) => setEditing({ ...mine, title: e.target.value })} />
          <label className="form-label small" htmlFor={`kb-edit-content-${en.id}`}>Approved answer</label>
          <textarea id={`kb-edit-content-${en.id}`} className="form-control form-control-sm mb-1" rows={3} minLength={10} maxLength={4000} value={mine.content} onChange={(e) => setEditing({ ...mine, content: e.target.value })} />
          <button type="button" className="btn btn-sm btn-primary me-2" disabled={busy || mine.title.trim().length < 3 || mine.content.trim().length < 10} onClick={() => onSave(en)}>Save</button>
          <button type="button" className="btn btn-sm btn-link" onClick={() => setEditing(null)}>Cancel</button>
        </div>
      ) : (
        <p className="small mb-0"><strong>{en.title}</strong> <span className={en.status === 'retired' ? 'text-muted' : ''}>{en.content}</span></p>
      )}
      {!mine && (
        <div className="small">
          <button type="button" className="btn btn-sm btn-link p-0 me-3" disabled={busy} onClick={() => setEditing({ id: en.id, title: en.title, content: en.content })}>Edit</button>
          <button type="button" className="btn btn-sm btn-link p-0" disabled={busy} onClick={() => onStatus(en, en.status === 'active' ? 'retired' : 'active')}>{en.status === 'active' ? 'Retire' : 'Make active'}</button>
        </div>
      )}
    </li>
  );
}
