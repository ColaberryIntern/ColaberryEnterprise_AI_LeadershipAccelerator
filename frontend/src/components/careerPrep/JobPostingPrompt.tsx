import React, { useState } from 'react';
import { putJobPosting } from './careerPrepApi';

/**
 * Career Prep (2026-12-22 usage findings): only 2 of 8 interviews had a job posting, so most practice used the
 * short generic question bank. When the interview being practiced has no questions of its own, the Session
 * tab's start screen asks for the posting. Saving it writes questions from the posting (server side), then
 * the room reloads so the next session uses them. Optional: Start today's session works without it.
 *
 * Failure: the box keeps the pasted text and shows one plain line; nothing retries on its own. A save whose
 * question writing failed keeps the posting and says so, so pasting again is the retry.
 */
const MIN = 40; // the server's floor (PostingBody): less could not ground a question

export function JobPostingPrompt({ interviewId, onSaved }: { interviewId: string; onSaved?: () => void }): React.ReactElement {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const ready = text.trim().length >= MIN && !busy;
  const save = async (): Promise<void> => {
    setBusy(true); setNote(null);
    try {
      const r = await putJobPosting(interviewId, text.trim());
      if (r.questions?.length) { onSaved?.(); return; }
      setNote('Saved the posting, but I could not write questions from it this time. Paste it again to retry.');
    } catch {
      setNote('Could not save the job posting. Check your connection and try again.');
    } finally { setBusy(false); }
  };
  return (
    <div className="cp-callout cp-form" data-testid="cp-posting-prompt" style={{ marginBottom: 12 }}>
      <b>Practice with this job&apos;s own questions</b>
      <p>Paste the job posting and I will write the questions this interviewer is likely to ask. Without it, you get general questions.</p>
      <label htmlFor="cp-posting-text" className="visually-hidden">Job posting</label>
      <textarea id="cp-posting-text" rows={4} value={text} maxLength={20_000} onChange={(e) => setText(e.target.value)} placeholder="Paste the job posting here" data-testid="cp-posting-text" style={{ width: '100%', marginTop: 8 }} />
      <p style={{ marginTop: 8 }}>
        <button type="button" className="cp-ghost" disabled={!ready} onClick={() => void save()} data-testid="cp-posting-save">{busy ? 'Writing your questions...' : 'Use this posting'}</button>
      </p>
      {note && <p role="alert" className="cp-form-problem" data-testid="cp-posting-note">{note}</p>}
    </div>
  );
}
