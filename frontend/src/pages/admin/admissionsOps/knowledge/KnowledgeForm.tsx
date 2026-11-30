import React, { useState } from 'react';
import { SectionCard } from '../../../../components/admin/shell';
import { addDocument, type KnowledgeKind, type KnowledgeStatus } from '../../../../services/admissionsOpsKnowledgeApi';

/**
 * Add a document, or a new version of one (AO5.4). A save is always a new version, never an edit. Anyone with the
 * section may save a draft or one for review; the server lets only leadership approve or retire a version and says so.
 */
const errorOf = (err: unknown) => (err as { response?: { data?: { error?: string } } })?.response?.data?.error ?? 'The document was not saved.';

export default function KnowledgeForm({ docKey, title, onDone, onCancel }: { docKey?: string; title?: string; onDone: () => void; onCancel: () => void }): React.ReactElement {
  const [f, setF] = useState({ kind: 'policy' as KnowledgeKind, title: title ?? '', area: '', effective_on: '', status: 'draft' as KnowledgeStatus, body: '', channel: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setF((x) => ({ ...x, [k]: e.target.value }));
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true); setError(null);
    addDocument({ ...(docKey ? { doc_key: docKey } : {}), kind: f.kind, title: f.title, area: f.area, effective_on: f.effective_on, status: f.status, body: f.body, ...(f.channel.trim() ? { channel: f.channel } : {}) })
      .then(onDone).catch((err) => setError(errorOf(err))).finally(() => setBusy(false));
  };
  return (
    <SectionCard title={docKey ? `New version of ${title}` : 'Add a document'} icon="add-line">
      <form className="row g-2" onSubmit={submit} data-testid="knowledge-form">
        <label className="col-6 col-md-3 small">Kind
          <select className="form-select form-select-sm" value={f.kind} onChange={set('kind')} disabled={!!docKey} data-testid="kf-kind">
            <option value="policy">Policy</option><option value="procedure">Procedure</option><option value="decision">Leadership decision</option><option value="template">Template</option>
          </select>
        </label>
        <label className="col-12 col-md-5 small">Title<input className="form-control form-control-sm" maxLength={200} required value={f.title} onChange={set('title')} data-testid="kf-title" /></label>
        <label className="col-6 col-md-4 small">Area<input className="form-control form-control-sm" maxLength={64} required value={f.area} onChange={set('area')} data-testid="kf-area" /></label>
        <label className="col-6 col-md-3 small">In effect from<input className="form-control form-control-sm" type="date" required value={f.effective_on} onChange={set('effective_on')} data-testid="kf-date" /></label>
        <label className="col-6 col-md-3 small">Status
          <select className="form-select form-select-sm" value={f.status} onChange={set('status')} data-testid="kf-status">
            <option value="draft">Draft</option><option value="under_review">Under review</option><option value="approved">Approved (leadership)</option><option value="retired">Retired: withdraws it (leadership)</option>
          </select>
        </label>
        <label className="col-12 col-md-6 small">Channel (templates)<input className="form-control form-control-sm" maxLength={64} value={f.channel} onChange={set('channel')} /></label>
        <label className="col-12 small">Text<textarea className="form-control form-control-sm" rows={6} required maxLength={20000} value={f.body} onChange={set('body')} data-testid="kf-body" /></label>
        {error && <p className="col-12 small mb-0" role="alert" data-testid="kf-error">{error}</p>}
        <div className="col-12 d-flex gap-2">
          <button type="submit" className="btn btn-sm btn-primary" disabled={busy} data-testid="kf-save">{busy ? 'Saving' : 'Save as a new version'}</button>
          <button type="button" className="btn btn-sm btn-outline-secondary" onClick={onCancel}>Cancel</button>
        </div>
      </form>
    </SectionCard>
  );
}
