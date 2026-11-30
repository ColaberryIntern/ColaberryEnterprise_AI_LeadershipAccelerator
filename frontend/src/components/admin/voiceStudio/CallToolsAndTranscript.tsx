import React, { useState } from 'react';
import { getTranscript, statusOf, studioErrorMessage, type CallDetail } from '../../../services/voiceStudioApi';

/**
 * AB2.3, inside Call detail: each tool run (name, decision, status, how long), and the transcript on request.
 * The transcript is never loaded with the page: a full admin asks for it, the server logs that view first,
 * and the text arrives with phone numbers, emails and links removed. Test calls keep no transcript.
 */
const REASON: Record<string, string> = {
  test_or_unlogged_call: 'No transcript is kept for this call (test calls keep none).',
  no_transcript_stored: 'The post-call record has no transcript.',
};
const seconds = (a: string, b: string | null): string => (b ? `${Math.max(0, (Date.parse(b) - Date.parse(a)) / 1000).toFixed(1)} s` : 'running');

export default function CallToolsAndTranscript({ detail }: { detail: CallDetail }): React.ReactElement {
  const [text, setText] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const tools = detail.tools ?? [];

  const show = async () => {
    setBusy(true); setNote(null);
    try {
      const r = await getTranscript(detail.call.id);
      if (r.available) setText(r.text); else setNote(REASON[r.reason] ?? 'No transcript is available.');
    } catch (e) {
      setNote(statusOf(e) === 403 ? 'Reading a transcript needs a full administrator.' : studioErrorMessage(e, 'The transcript could not be shown, and no view was logged.'));
    } finally { setBusy(false); }
  };

  return (
    <div className="mt-3">
      <h3 className="h6">Tool runs</h3>
      {tools.length === 0 ? <p className="small text-muted" data-testid="tools-none">No tools were used on this call.</p> : (
        <div className="table-responsive">
          <table className="table table-sm small mb-2" data-testid="tool-runs">
            <thead className="table-light"><tr><th scope="col">Tool</th><th scope="col">Decision</th><th scope="col">Status</th><th scope="col" className="text-end">Took</th></tr></thead>
            <tbody>{tools.map((t, i) => (
              <tr key={`${t.tool_name}-${i}`}><td>{t.tool_name.replace(/_/g, ' ')}</td><td>{t.auth_decision.replace(/_/g, ' ')}</td><td>{t.status.replace(/_/g, ' ')}</td><td className="text-end">{seconds(t.started_at, t.ended_at)}</td></tr>
            ))}</tbody>
          </table>
        </div>
      )}
      <h3 className="h6 mt-3">Transcript</h3>
      {text === null ? (
        <>
          <button type="button" className="btn btn-sm btn-outline-secondary" disabled={busy} onClick={() => { void show(); }}>Show transcript (this view is logged)</button>
          <div role="status" aria-live="polite">{note && <p className="small text-muted mt-2 mb-0" data-testid="transcript-note">{note}</p>}</div>
        </>
      ) : (
        <pre className="small bg-light border rounded p-2 mb-0" style={{ whiteSpace: 'pre-wrap', maxHeight: 320 }} data-testid="transcript" tabIndex={0} aria-label="Call transcript, redacted">{text}</pre>
      )}
    </div>
  );
}
