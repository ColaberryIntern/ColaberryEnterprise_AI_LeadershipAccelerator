import React, { useRef, useState } from 'react';
import { card, h2, muted, pillBtn } from '../../portal/company/companyUi';
import { uploadClientFile, downloadClientFile, type ClientFilesScreen, type ClientFileView } from '../../../services/clientPortalApi';
import { fmtDay } from './clientPortalFormat';

/**
 * EP1.5 the parts of Files and requests: what we need from you (with an upload per request), files we
 * shared, and your other uploads. Upload buttons appear only for contributors and admins (canUpload).
 */

const list: React.CSSProperties = { listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: 'var(--space-3)' };
const lineBtn: React.CSSProperties = { ...pillBtn, background: 'transparent', color: 'var(--text-link)', border: 'var(--border-1) solid var(--border-default)', minHeight: 44 };
const STATUS_WORD: Record<string, string> = { open: 'Needed', submitted: 'Sent, waiting on us', accepted: 'Received' };
const ACCEPT = '.pdf,.docx,.pptx,.xlsx,.txt,.csv,.png,.jpg,.jpeg';

export const sizeWord = (n: number): string => (n >= 1024 * 1024 ? `${(n / (1024 * 1024)).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

const reasonOf = (e: unknown): string => {
  const r = (e as { response?: { status?: number; data?: { error?: string } } })?.response;
  if (r?.status === 413) return 'That file is over 25 MB.';
  return r?.data?.error || 'That upload did not go through. Please try again.';
};

export function UploadButton({ requestId, label, onDone }: { requestId?: string; label: string; onDone: () => void }): React.ReactElement {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const pick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setBusy(true);
    setNote(null);
    try {
      const r = await uploadClientFile(file, requestId);
      setNote({ ok: true, text: r.created ? `${file.name} sent.` : `${file.name} was already here.` });
      onDone();
    } catch (err) {
      setNote({ ok: false, text: reasonOf(err) });
    } finally {
      setBusy(false);
    }
  };
  return (
    <div>
      <input ref={input} type="file" accept={ACCEPT} hidden onChange={pick} data-testid={`upload-input-${requestId || 'general'}`} aria-label={label} />
      <button type="button" style={{ ...pillBtn, minHeight: 44 }} disabled={busy} onClick={() => input.current?.click()}>{busy ? 'Uploading...' : label}</button>
      {note ? <p role={note.ok ? 'status' : 'alert'} style={{ ...muted, marginTop: 'var(--space-2)', color: note.ok ? 'var(--text-body)' : 'var(--color-danger, #B42318)' }}>{note.text}</p> : null}
    </div>
  );
}

export function FileLine({ f }: { f: ClientFileView }): React.ReactElement {
  return (
    <li style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 'var(--space-3)', flexWrap: 'wrap' }}>
      <span style={{ minWidth: 0, overflowWrap: 'anywhere' }}><b>{f.name}</b> <span style={muted}>{sizeWord(f.size)}</span></span>
      <button type="button" style={lineBtn} onClick={() => downloadClientFile(f.id, f.name)} aria-label={`Download ${f.name}`}>Download</button>
    </li>
  );
}

export function RequestsCard({ requests, canUpload, reload }: { requests: ClientFilesScreen['requests']; canUpload: boolean; reload: () => void }): React.ReactElement {
  return (
    <section style={card} aria-labelledby="req-h" data-testid="card-requests">
      <h2 id="req-h" style={{ ...h2, marginBottom: 'var(--space-4)' }}>What we need from you</h2>
      {requests.length === 0 ? <p style={muted}>Nothing needed from you right now.</p> : (
        <ul style={list}>
          {requests.map((r) => (
            <li key={r.id} data-testid="request-item" data-status={r.status} style={{ paddingBottom: 'var(--space-3)', borderBottom: 'var(--border-1) solid var(--border-subtle)', display: 'grid', gap: 'var(--space-2)' }}>
              <div style={{ fontWeight: 700, color: 'var(--text-strong)', overflowWrap: 'anywhere' }}>{r.title}</div>
              <div style={muted}>{[STATUS_WORD[r.status] || r.status, r.dueOn ? `Due ${fmtDay(r.dueOn)}` : null, r.ownerName ? `owner: ${r.ownerName}` : null].filter(Boolean).join(' · ')}</div>
              {r.detail ? <div style={muted}>{r.detail}</div> : null}
              {r.files.length ? <ul style={list}>{r.files.map((f) => <FileLine key={f.id} f={f} />)}</ul> : null}
              {canUpload && r.status !== 'accepted' ? <UploadButton requestId={r.id} label={r.files.length ? 'Send another file' : 'Upload'} onDone={reload} /> : null}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export function FileListCard({ title, files, empty, testid, children }: { title: string; files: ClientFileView[]; empty: string; testid: string; children?: React.ReactNode }): React.ReactElement {
  return (
    <section style={card} data-testid={testid}>
      <h2 style={{ ...h2, marginBottom: 'var(--space-4)' }}>{title}</h2>
      {files.length === 0 ? <p style={muted}>{empty}</p> : <ul style={list}>{files.map((f) => <FileLine key={f.id} f={f} />)}</ul>}
      {children ? <div style={{ marginTop: 'var(--space-4)' }}>{children}</div> : null}
    </section>
  );
}
