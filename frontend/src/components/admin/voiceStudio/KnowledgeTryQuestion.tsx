import React, { useState } from 'react';
import { studioErrorMessage, tryKnowledgeQuestion } from '../../../services/voiceStudioApi';

/**
 * "Try a question": type what a caller would ask and see the approved answers the agent's knowledge lookup finds
 * in this source (the same search a call runs, best first, at most three). Read-only: nothing is saved, no call
 * is placed. Nothing found means the agent would say a teammate will follow up with the exact answer.
 */
type Result = { q: string; matches: Array<{ id: string; title: string; content: string }> };

export default function KnowledgeTryQuestion({ sourceKey }: { sourceKey: string }): React.ReactElement {
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Result | null>(null);
  const [error, setError] = useState<string | null>(null);

  const ask = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setError(null);
    try { const asked = q.trim(); setResult({ q: asked, matches: await tryKnowledgeQuestion(sourceKey, asked) }); } catch (err) {
      setResult(null); setError(studioErrorMessage(err, 'The question could not be tried.'));
    } finally { setBusy(false); }
  };

  return (
    <div className="border rounded p-2 mb-3" data-testid="kb-try">
      <form onSubmit={ask} aria-label="Try a caller question">
        <label className="form-label small fw-semibold" htmlFor={`kb-try-q-${sourceKey}`}>Try a question</label>
        <div className="d-flex gap-2">
          <input id={`kb-try-q-${sourceKey}`} className="form-control form-control-sm" required minLength={3} maxLength={300} value={q}
            onChange={(e) => setQ(e.target.value)} placeholder="How much is an oil change?" />
          <button type="submit" className="btn btn-sm btn-outline-primary" disabled={busy || q.trim().length < 3}>Ask</button>
        </div>
        <p className="small text-muted mb-0 mt-1">Shows what the agent would find in this source on a call. Only approved answers count.</p>
      </form>
      <div role="status" aria-live="polite">
        {error && <p className="small text-danger mt-2 mb-0" data-testid="kb-try-error">{error}</p>}
        {result && (result.matches.length === 0 ? (
          <p className="small mt-2 mb-0" data-testid="kb-try-none">
            Nothing found for "{result.q}". The agent would say a teammate will follow up with the exact answer. Add an answer that uses the caller's words.
          </p>
        ) : (
          <div className="mt-2" data-testid="kb-try-matches">
            <p className="small mb-1">For "{result.q}" the agent would read:</p>
            <ol className="small mb-0 ps-3">
              {result.matches.map((m) => <li key={m.id}><strong>{m.title}:</strong> {m.content}</li>)}
            </ol>
          </div>
        ))}
      </div>
    </div>
  );
}
