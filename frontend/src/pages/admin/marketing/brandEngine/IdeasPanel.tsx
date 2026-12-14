import React, { useCallback, useEffect, useRef, useState } from 'react';
import * as ideasApi from '../../../../services/brandIdeasApi';
import type { Idea } from '../../../../services/brandIdeasApi';
import { centralWhen, errorText } from './queueView';

/**
 * Ideas inbox (BE3.1, BCE-05/06): type an idea, or record / pick a voice note, on the phone.
 * Saved ideas list newest first. A voice note shows its transcription state; a failed or paused one
 * has Retry. Dismiss removes an idea for good (it is never suggested again).
 */

const SOURCE_LABEL: Record<string, string> = { typed: 'Typed', voice: 'Voice note', monday_session: 'Monday session', shipped_work: 'Shipped work', backlog: 'Backlog clip' };

/** Plain words for a voice note's state; null when there is nothing to say. */
export function transcriptionNote(idea: Idea): { text: string; retry: boolean } | null {
  const t = idea.transcription;
  if (!t || t.status === 'done') return null;
  if (t.status === 'pending') return { text: 'Transcribing…', retry: false };
  if (t.status === 'paused_cap') return { text: "Saved. Transcription is paused: today's AI budget is used up. Retry tomorrow.", retry: true };
  if (t.error_class === 'AudioMissing') return { text: 'The recording is gone. Dismiss this and record it again.', retry: false };
  if (t.error_class === 'EmptyTranscript') return { text: 'No speech was heard in this recording.', retry: true };
  return { text: `Transcription failed (${t.error_class ?? 'unknown'}). Your recording is kept.`, retry: true };
}

export default function IdeasPanel({ brandId }: { brandId: string }) {
  const [ideas, setIdeas] = useState<Idea[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [shipOpen, setShipOpen] = useState(false);
  const [shipRef, setShipRef] = useState('');
  const [shipLine, setShipLine] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);

  const refresh = useCallback(async () => {
    try { setIdeas(await ideasApi.listIdeas(brandId)); setLoadError(null); }
    catch (err) { setLoadError(errorText(err, 'Could not load your ideas.')); }
  }, [brandId]);
  useEffect(() => { setIdeas(null); refresh(); }, [refresh]);

  const upsert = (idea: Idea) => setIdeas((list) => {
    const rest = (list ?? []).filter((i) => i.id !== idea.id);
    return idea.state === 'dismissed' ? rest : [idea, ...rest].sort((a, b) => b.created_at.localeCompare(a.created_at));
  });

  async function run(key: string, fn: () => Promise<Idea>): Promise<boolean> {
    setBusy(key); setError(null);
    try { upsert(await fn()); return true; }
    catch (err) { setError(errorText(err, 'That did not save. Try again.')); return false; }
    finally { setBusy(null); }
  }

  const add = async (e: React.FormEvent) => {
    e.preventDefault();
    const words = text.trim();
    if (!words) return;
    const captureId = ideasApi.newCaptureId();
    if (await run('add', async () => (await ideasApi.captureText(brandId, words, captureId)).idea)) setText('');
  };

  const ship = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!shipRef.trim() || !shipLine.trim()) return;
    if (await run('ship', async () => (await ideasApi.markShipped(brandId, shipRef.trim(), shipLine.trim())).idea)) {
      setShipRef(''); setShipLine(''); setShipOpen(false);
    }
  };

  const onFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const captureId = ideasApi.newCaptureId();
    await run('voice', async () => (await ideasApi.captureVoice(brandId, file, file.name || 'voice-note.webm', captureId)).idea);
  };

  return (
    <section role="tabpanel" data-testid="ideas-panel">
      <form onSubmit={add} className="mb-3">
        <label htmlFor="be-idea-text" className="form-label small fw-semibold mb-1">New idea</label>
        <textarea id="be-idea-text" className="form-control mb-2" rows={3} maxLength={3000} value={text}
          onChange={(e) => setText(e.target.value)} placeholder="What did you see, build or learn that is worth a post?" />
        <div className="d-flex gap-2">
          <button type="submit" className="btn btn-primary be-tap flex-fill" disabled={!text.trim() || busy !== null}>
            {busy === 'add' ? 'Saving…' : 'Save idea'}
          </button>
          <button type="button" className="btn btn-outline-primary be-tap flex-fill" disabled={busy !== null} onClick={() => fileRef.current?.click()}>
            {busy === 'voice' ? 'Uploading…' : 'Voice note'}
          </button>
          <input ref={fileRef} type="file" accept="audio/*" capture="user" className="d-none" data-testid="idea-voice-input" onChange={onFile} />
        </div>
      </form>

      {!shipOpen && (
        <button type="button" className="btn btn-link btn-sm px-0 mb-2" onClick={() => setShipOpen(true)}>Mark shipped work as shareable</button>
      )}
      {shipOpen && (
        <form onSubmit={ship} className="card be-post mb-3" data-testid="ship-form">
          <label htmlFor="be-ship-ref" className="form-label small fw-semibold mb-1">Link or id of the work</label>
          <input id="be-ship-ref" className="form-control mb-2" maxLength={500} value={shipRef} onChange={(e) => setShipRef(e.target.value)} placeholder="https://… or a ticket id" />
          <label htmlFor="be-ship-line" className="form-label small fw-semibold mb-1">One line: what shipped</label>
          <input id="be-ship-line" className="form-control mb-2" maxLength={200} value={shipLine} onChange={(e) => setShipLine(e.target.value)} />
          <div className="d-flex be-acts">
            <button type="submit" className="btn btn-primary" disabled={!shipRef.trim() || !shipLine.trim() || busy !== null}>{busy === 'ship' ? 'Saving…' : 'Save as idea'}</button>
            <button type="button" className="btn btn-outline-secondary" onClick={() => setShipOpen(false)}>Cancel</button>
          </div>
        </form>
      )}

      {error && <div className="alert alert-danger small py-2" role="alert">{error}</div>}
      {loadError && (
        <div className="alert alert-danger small d-flex align-items-center gap-2" role="alert">
          <span>{loadError}</span>
          <button type="button" className="btn btn-sm btn-outline-dark ms-auto be-tap" onClick={refresh}>Try again</button>
        </div>
      )}
      {ideas === null && !loadError && <div className="text-secondary small" role="status">Loading your ideas…</div>}
      {ideas?.length === 0 && <p className="text-secondary small">No ideas yet. Anything you save here can become a post; nothing posts without your approval.</p>}

      <div className="d-grid gap-2">
        {(ideas ?? []).map((idea) => {
          const note = transcriptionNote(idea);
          return (
            <article key={idea.id} className="card be-post" data-testid="idea-card">
              <div className="d-flex justify-content-between gap-2 small text-secondary mb-1">
                <span>{centralWhen(idea.created_at)} · {SOURCE_LABEL[idea.source] ?? 'Idea'}</span>
                {idea.note && <span className="badge bg-warning text-dark">Note</span>}
                {idea.state === 'planned' && <span className="badge bg-info text-dark">Planned</span>}
              </div>
              <div className="fw-semibold be-body">{idea.title}</div>
              {idea.body && idea.body !== idea.title && <div className="be-body text-secondary mt-1">{idea.body}</div>}
              {note && <div className="small mt-2" role="status">{note.text}</div>}
              <div className="d-flex be-acts mt-2">
                {note?.retry && (
                  <button type="button" className="btn btn-outline-primary" disabled={busy !== null}
                    onClick={() => run(idea.id, async () => (await ideasApi.retry(brandId, idea.id)).idea)}>
                    {busy === idea.id ? 'Retrying…' : 'Retry'}
                  </button>
                )}
                <button type="button" className="btn btn-outline-secondary" disabled={busy !== null}
                  onClick={() => run(idea.id, async () => (await ideasApi.dismiss(brandId, idea.id)).idea)}>
                  Dismiss
                </button>
              </div>
            </article>
          );
        })}
      </div>
    </section>
  );
}
