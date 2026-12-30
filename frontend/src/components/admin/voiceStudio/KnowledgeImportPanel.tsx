import React, { useCallback, useEffect, useRef, useState } from 'react';
import { StatusBadge } from '../shell';
import {
  applyKnowledgeImport, latestKnowledgeImport, startKnowledgeImport, statusOf, studioErrorMessage,
  type ImportDraft, type KnowledgeImport,
} from '../../../services/voiceStudioApi';

/**
 * Website import for one knowledge source: read a business's own site (up to 25 pages) into DRAFT answers.
 * Nothing reaches a call until a full admin ticks drafts and approves them. Each draft shows the page it came
 * from and whether it is new, changes an existing answer, or is already there. Prices and phone numbers that
 * do not appear on the cited page were already dropped by the server. Re-importing later shows what changed.
 */
const POLL_MS = 4000;
const STATE_LABEL: Record<ImportDraft['state'], { label: string; tone: 'info' | 'warning' | 'neutral' }> = {
  new: { label: 'new', tone: 'info' }, changed: { label: 'changes an answer', tone: 'warning' }, same: { label: 'already there', tone: 'neutral' },
};
const FAILED: Record<string, string> = {
  SiteUnreadable: 'The site could not be read. Check the address, or try a specific page such as its prices page.',
  ModelUnavailable: 'The pages were read but drafting timed out. Press Import again.',
  ModelReplyInvalid: 'The pages were read but the drafts came back unusable. Press Import again.',
  Abandoned: 'The import stopped before finishing (the server restarted). Press Import again.',
};

export default function KnowledgeImportPanel({ sourceKey, onApplied }: { sourceKey: string; onApplied: () => void }): React.ReactElement {
  const [imp, setImp] = useState<KnowledgeImport | null>(null);
  const [url, setUrl] = useState('');
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: 'success' | 'danger'; text: string } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const refresh = useCallback(async () => {
    try {
      const r = await latestKnowledgeImport(sourceKey);
      setImp(r);
      if (r?.state === 'ready') setPicked(new Set(r.drafts.filter((d) => d.state !== 'same' && !d.applied).map((d) => d.id)));
      if (r?.state === 'running') timer.current = setTimeout(() => { void refresh(); }, POLL_MS);
    } catch { setImp(null); }
  }, [sourceKey]);
  useEffect(() => { setImp(null); setMsg(null); void refresh(); return () => { if (timer.current) clearTimeout(timer.current); }; }, [refresh]);

  const start = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setMsg(null);
    try { await startKnowledgeImport(sourceKey, url.trim()); await refresh(); } catch (err) {
      setMsg({ tone: 'danger', text: statusOf(err) === 403 ? 'Importing needs a full administrator.' : studioErrorMessage(err, 'The import did not start. Check the address.') });
    } finally { setBusy(false); }
  };
  const apply = async () => {
    if (!imp) return;
    setBusy(true); setMsg(null);
    try {
      const r = await applyKnowledgeImport(sourceKey, imp.id, [...picked]);
      setMsg({ tone: 'success', text: `${r.added} added, ${r.changed} updated. The next call of an agent using this source can find them.` });
      await refresh(); onApplied();
    } catch (err) {
      setMsg({ tone: 'danger', text: statusOf(err) === 403 ? 'Approving needs a full administrator.' : studioErrorMessage(err, 'The answers were not added.') });
    } finally { setBusy(false); }
  };
  const toggle = (id: string) => setPicked((cur) => { const n = new Set(cur); if (n.has(id)) n.delete(id); else n.add(id); return n; });

  const pending = imp?.state === 'ready' ? imp.drafts.filter((d) => !d.applied) : [];
  return (
    <div className="border rounded p-2 mb-3" data-testid="kb-import">
      <form onSubmit={start} aria-label="Import from a website">
        <label className="form-label small fw-semibold" htmlFor="kb-import-url">Import from a website</label>
        <div className="d-flex gap-2">
          <input id="kb-import-url" className="form-control form-control-sm" required maxLength={500} value={url} onChange={(e) => setUrl(e.target.value)} placeholder="mavis.com, or a pricing page" />
          <button type="submit" className="btn btn-sm btn-outline-primary text-nowrap" disabled={busy || imp?.state === 'running' || url.trim().length < 4}>Import</button>
        </div>
        <p className="small text-muted mb-0 mt-1">Reads up to 25 pages of that site into drafts. Nothing reaches a call until you approve it.</p>
      </form>
      <div role="status" aria-live="polite">
        {msg && <div className={`alert alert-${msg.tone} small mt-2 mb-0`} data-testid="kb-import-msg">{msg.text}</div>}
        {imp?.state === 'running' && <p className="small mt-2 mb-0" data-testid="kb-import-running"><span className="spinner-border spinner-border-sm me-2" aria-hidden="true" />Reading {imp.url} and drafting answers, about a minute.</p>}
        {imp?.state === 'failed' && <p className="small text-danger mt-2 mb-0" data-testid="kb-import-failed">{FAILED[imp.errorClass ?? ''] ?? 'The import failed. Press Import again.'}</p>}
      </div>
      {imp?.state === 'ready' && (
        <div className="mt-2" data-testid="kb-import-ready">
          <p className="small mb-2">
            From {imp.url}: read {imp.pages.length} pages{imp.failedPages ? ` (${imp.failedPages} could not be read)` : ''}, {imp.drafts.length} drafts
            {imp.dropped ? `, ${imp.dropped} left out (a price or number not on its page, or a duplicate)` : ''}.
          </p>
          {pending.length === 0 ? <p className="small text-muted mb-0" data-testid="kb-import-none">Every draft from this import is already in this source.</p> : (
            <>
              <ul className="list-unstyled d-grid gap-2 mb-2" data-testid="kb-import-drafts">
                {pending.map((d) => (
                  <li key={d.id} className="border-bottom pb-2">
                    <div className="form-check">
                      <input className="form-check-input" type="checkbox" id={`kb-d-${d.id}`} checked={picked.has(d.id)} disabled={d.state === 'same'} onChange={() => toggle(d.id)} />
                      <label className="form-check-label small" htmlFor={`kb-d-${d.id}`}><strong>{d.title}</strong></label>{' '}
                      <StatusBadge label={STATE_LABEL[d.state].label} tone={STATE_LABEL[d.state].tone} />
                    </div>
                    <p className="small mb-1 ms-4">{d.content}</p>
                    <a className="small ms-4" href={d.url} target="_blank" rel="noopener noreferrer">From {new URL(d.url).pathname}</a>
                  </li>
                ))}
              </ul>
              <button type="button" className="btn btn-sm btn-primary" disabled={busy || picked.size === 0} onClick={() => { void apply(); }}>Approve {picked.size} selected</button>
            </>
          )}
        </div>
      )}
    </div>
  );
}
