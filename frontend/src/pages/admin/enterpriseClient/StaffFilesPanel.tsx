import React, { useCallback, useEffect, useRef, useState } from 'react';
import api from '../../../utils/api';
import { SectionCard, StatusBadge } from '../../../components/admin/shell';
import { errorOf } from './clientTypes';

/**
 * EP1.5 staff side of client files: everything the client uploaded and everything we shared, each with
 * "Client sees it" (a share is internal until ticked) and a download; plus "Share a file".
 */
export interface StaffFile { id: string; name: string; size: number; mime: string; direction: string; requestId: string | null; clientVisible: boolean; uploadedAt: string; byClient: boolean }

const ACCEPT = '.pdf,.docx,.pptx,.xlsx,.txt,.csv,.png,.jpg,.jpeg';

async function download(url: string, name: string): Promise<void> {
  const { data } = await api.get(url, { responseType: 'blob' });
  const href = URL.createObjectURL(data as Blob);
  const a = document.createElement('a');
  a.href = href; a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(href), 1000);
}

function ShareForm({ base, busy, run }: { base: string; busy: boolean; run: (fn: () => Promise<unknown>) => Promise<boolean> }): React.ReactElement {
  const input = useRef<HTMLInputElement>(null);
  const [visible, setVisible] = useState(false);
  const pick = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const body = new FormData();
    body.append('clientVisible', String(visible));
    body.append('file', file);
    run(() => api.post(base, body));
  };
  return (
    <div className="d-flex flex-wrap gap-3 align-items-center mt-3" data-testid="share-form">
      <input ref={input} type="file" accept={ACCEPT} hidden onChange={pick} data-testid="share-input" aria-label="File to share" />
      <button type="button" className="btn btn-primary btn-sm" disabled={busy} onClick={() => input.current?.click()}>Share a file</button>
      <div className="form-check mb-0">
        <input id="share-visible" className="form-check-input" type="checkbox" checked={visible} onChange={(e) => setVisible(e.target.checked)} />
        <label className="form-check-label small" htmlFor="share-visible">Client sees it</label>
      </div>
      <span className="small text-muted">Up to 25 MB. Internal unless ticked.</span>
    </div>
  );
}

function FileRow({ f, base, busy, run }: { f: StaffFile; base: string; busy: boolean; run: (fn: () => Promise<unknown>) => Promise<boolean> }): React.ReactElement {
  return (
    <tr data-testid="file-row">
      <td><div className="fw-semibold text-break">{f.name}</div><div className="small text-muted">{f.byClient ? 'From the client' : 'Shared by us'} · {Math.max(1, Math.round(f.size / 1024))} KB{f.requestId ? ' · answers a request' : ''}</div></td>
      <td>
        <div className="form-check mb-0">
          <input id={`f-vis-${f.id}`} className="form-check-input" type="checkbox" checked={f.clientVisible} disabled={busy} onChange={(e) => run(() => api.patch(`${base}/${f.id}`, { clientVisible: e.target.checked }))} />
          <label className="form-check-label small" htmlFor={`f-vis-${f.id}`}>{f.clientVisible ? <StatusBadge label="Client sees it" tone="success" /> : <StatusBadge label="Internal" tone="neutral" />}</label>
        </div>
      </td>
      <td className="text-end"><button type="button" className="btn btn-outline-primary btn-sm" onClick={() => run(() => download(`${base}/${f.id}/download`, f.name))} aria-label={`Download ${f.name}`}>Download</button></td>
    </tr>
  );
}

export default function StaffFilesPanel({ clientId }: { clientId: string }): React.ReactElement {
  const base = `/api/admin/enterprise-clients/${clientId}/portal/files`;
  const [items, setItems] = useState<StaffFile[] | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    try { setItems((await api.get(base)).data.files); } catch (e) { setError(errorOf(e)); }
  }, [base]);
  useEffect(() => { load(); }, [load]);
  const run = async (fn: () => Promise<unknown>): Promise<boolean> => {
    setBusy(true); setError('');
    try { await fn(); await load(); return true; } catch (e) { setError(errorOf(e)); return false; } finally { setBusy(false); }
  };
  return (
    <SectionCard title="Client files" icon="folder-shared-line">
      {error ? <div className="alert alert-danger py-1 px-2 small" role="alert">{error}</div> : null}
      {items && items.length ? (
        <div className="table-responsive"><table className="table table-sm align-middle mb-0"><tbody>
          {items.map((f) => <FileRow key={f.id} f={f} base={base} busy={busy} run={run} />)}
        </tbody></table></div>
      ) : items ? <p className="small text-muted mb-0" data-testid="files-empty">No files yet.</p> : null}
      <ShareForm base={base} busy={busy} run={run} />
    </SectionCard>
  );
}
