import React, { useState } from 'react';
import * as resultsApi from '../../../../services/brandResultsApi';
import type { ImportResult, ResultRow } from '../../../../services/brandResultsApi';
import { errorText } from './queueView';

/**
 * Import LinkedIn's export (BE7.3, BCE-30). A row that matches no post is listed, never guessed: Ali picks the post and
 * the same file is sent again with the choice. The server remembers it, so the next file matches by itself.
 */
export default function ResultsImport({ brandId, posts, onSaved }: { brandId: string; posts: ResultRow[]; onSaved: () => Promise<void> }) {
  const [file, setFile] = useState<File | null>(null);
  const [result, setResult] = useState<ImportResult | null>(null);
  const [picked, setPicked] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const send = async (f: File, choices: Record<string, string>) => {
    setBusy(true); setError(null);
    try {
      setResult(await resultsApi.importFile(brandId, f, choices));
      await onSaved();
    } catch (err) { setError(errorText(err, 'That file did not import. Try again.')); }
    finally { setBusy(false); }
  };

  const choose = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (!f) return;
    setResult(null); setPicked({}); setFile(null);
    const problem = resultsApi.exportProblem(f);
    if (problem) { setError(problem); return; }
    setFile(f);
    await send(f, {});
  };

  const chosen = Object.values(picked).filter(Boolean).length;
  return (
    <div className="card be-post mb-3" data-testid="results-import">
      <label className="fw-semibold mb-1" htmlFor="be-results-file">Add LinkedIn's numbers</label>
      <p className="small text-secondary mb-2">On LinkedIn, open your analytics, choose Export, then pick the file here. The same file twice changes nothing.</p>
      <input id="be-results-file" type="file" className="form-control be-tap" accept=".xlsx,.csv" disabled={busy} onChange={choose} data-testid="results-file" />
      {busy && <div className="small text-secondary mt-2" role="status">Reading the file…</div>}
      {error && <div className="small text-danger mt-2" role="alert" data-testid="results-import-error">{error}</div>}
      {result && (
        <div className="small mt-2" role="status" data-testid="results-import-done">
          {result.saved === 0 ? 'No posts were updated.' : `${result.saved} ${result.saved === 1 ? 'post' : 'posts'} updated, numbers to ${resultsApi.dayLabel(result.captured_on)}.`}
          {result.unreadable.length > 0 && ` ${result.unreadable.length} ${result.unreadable.length === 1 ? 'row' : 'rows'} could not be read.`}
        </div>
      )}
      {result && file && result.unmatched.length > 0 && (
        <div className="border-top pt-2 mt-2" data-testid="results-unmatched">
          <div className="small fw-semibold mb-1">Which post is this? ({result.unmatched.length})</div>
          <p className="small text-secondary mb-2">LinkedIn gave these a different id. Pick the post once and it is remembered. Leave anything that is not from here.</p>
          {result.unmatched.map((u) => (
            <div key={u.ref} className="mb-2">
              <div className="small">
                <a href={u.url} target="_blank" rel="noopener noreferrer">Open on LinkedIn</a>
                {u.published_on ? `, posted ${resultsApi.dayLabel(u.published_on)}` : ''}. {u.reason}
              </div>
              <select className="form-select be-tap" aria-label={`Post for ${u.url}`} value={picked[u.ref] ?? ''} disabled={busy} data-ref={u.ref}
                onChange={(e) => setPicked((p) => ({ ...p, [u.ref]: e.target.value }))}>
                <option value="">Not one of these</option>
                {posts.map((p) => <option key={p.id} value={p.id}>{p.title}</option>)}
              </select>
            </div>
          ))}
          <button type="button" className="btn btn-primary be-tap" disabled={busy || chosen === 0} data-testid="results-save-picks"
            onClick={() => send(file, Object.fromEntries(Object.entries(picked).filter(([, id]) => id)))}>Save my choices</button>
        </div>
      )}
    </div>
  );
}
