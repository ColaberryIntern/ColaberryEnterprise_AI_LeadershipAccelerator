import React, { useCallback, useEffect, useState } from 'react';
import * as clipsApi from '../../../../services/brandClipsApi';
import type { Clip } from '../../../../services/brandClipsApi';
import { errorText } from './queueView';

/**
 * Clip review (BE5.3, BCE-12 and BCE-13) for one transcribed video. Suggest asks the AI once; each suggestion shows
 * its window, hook, business problem and the transcript excerpt (and a link preview for linked videos). Ali can
 * adjust the window (30 to 90 seconds, inside the video), accept or dismiss. An accepted clip shows its clip spec:
 * timestamps, captions and script for whoever cuts it.
 */
export default function ClipReview({ brandId, videoId, url, durationS }: { brandId: string; videoId: string; url: string | null; durationS: number | null }) {
  const [clips, setClips] = useState<Clip[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ id: string; start: string; end: string } | null>(null);

  const load = useCallback(async () => {
    try { setClips(await clipsApi.listClips(brandId, videoId)); setError(null); }
    catch (err) { setError(errorText(err, 'Could not load the clips.')); }
  }, [brandId, videoId]);
  useEffect(() => { load(); }, [load]);

  async function act(key: string, fn: () => Promise<unknown>) {
    setBusy(key); setError(null);
    try { await fn(); await load(); }
    catch (err) { setError(errorText(err, 'That did not save. Try again.')); }
    finally { setBusy(null); }
  }

  const saveAdjust = () => {
    if (!editing) return;
    const start = Number(editing.start);
    const end = Number(editing.end);
    const problem = clipsApi.adjustProblem(start, end, durationS);
    if (problem) { setError(problem); return; }
    act(`a:${editing.id}`, async () => { await clipsApi.adjustClip(brandId, editing.id, start, end); setEditing(null); });
  };

  const open = (clips ?? []).filter((c) => c.status !== 'dismissed');

  return (
    <div className="mt-2 border-top pt-2" data-testid="clip-review">
      {error && <div className="alert alert-danger small py-1 mb-2" role="alert">{error}</div>}
      {clips === null && !error && <div className="text-secondary small" role="status">Loading clips…</div>}
      {clips?.length === 0 && (
        <button type="button" className="btn btn-sm btn-primary be-tap w-100" disabled={busy !== null}
          onClick={() => act('suggest', () => clipsApi.suggestClips(brandId, videoId))}>
          {busy === 'suggest' ? 'Finding clips…' : 'Suggest clips'}
        </button>
      )}
      {clips && clips.length > 0 && open.length === 0 && <p className="text-secondary small mb-0">All suggestions were dismissed.</p>}
      <div className="d-grid gap-2">
        {open.map((c) => {
          const preview = clipsApi.previewUrl(url, c);
          const media = c.status === 'accepted' ? clipsApi.mediaLine(c) : null;
          return (
            <div key={c.id} className="border rounded p-2 small" data-testid="clip-card">
              <div className="d-flex justify-content-between gap-2 text-secondary">
                <span>{clipsApi.clock(c.start_ms)} to {clipsApi.clock(c.end_ms)} · {Math.round((c.end_ms - c.start_ms) / 1000)}s</span>
                {c.confidence === 'lower' && <span className="badge text-bg-light border" title="No marked moments in this video">Lower confidence</span>}
              </div>
              <div className="fw-semibold mt-1">{c.hook}</div>
              <div className="text-secondary">Problem: {c.problem}</div>
              {c.excerpt && <blockquote className="mb-1 mt-1 ps-2 border-start fst-italic">{c.excerpt}</blockquote>}
              {preview && <a href={preview} target="_blank" rel="noopener noreferrer">Preview this window</a>}

              {c.status === 'suggested' && editing?.id !== c.id && (
                <div className="d-flex gap-2 mt-2">
                  <button type="button" className="btn btn-sm btn-success be-tap flex-fill" disabled={busy !== null}
                    onClick={() => act(`y:${c.id}`, () => clipsApi.acceptClip(brandId, c.id))}>
                    {busy === `y:${c.id}` ? 'Accepting…' : 'Accept'}
                  </button>
                  <button type="button" className="btn btn-sm btn-outline-secondary be-tap flex-fill" disabled={busy !== null}
                    onClick={() => setEditing({ id: c.id, start: String(c.start_ms / 1000), end: String(c.end_ms / 1000) })}>
                    Adjust
                  </button>
                  <button type="button" className="btn btn-sm btn-outline-danger be-tap flex-fill" disabled={busy !== null}
                    onClick={() => act(`n:${c.id}`, () => clipsApi.dismissClip(brandId, c.id))}>
                    {busy === `n:${c.id}` ? 'Dismissing…' : 'Dismiss'}
                  </button>
                </div>
              )}

              {editing?.id === c.id && (
                <div className="d-flex gap-2 mt-2 align-items-end">
                  <div>
                    <label htmlFor={`clip-start-${c.id}`} className="form-label small mb-0">Start (s)</label>
                    <input id={`clip-start-${c.id}`} type="number" className="form-control form-control-sm" value={editing.start}
                      onChange={(e) => setEditing({ ...editing, start: e.target.value })} />
                  </div>
                  <div>
                    <label htmlFor={`clip-end-${c.id}`} className="form-label small mb-0">End (s)</label>
                    <input id={`clip-end-${c.id}`} type="number" className="form-control form-control-sm" value={editing.end}
                      onChange={(e) => setEditing({ ...editing, end: e.target.value })} />
                  </div>
                  <button type="button" className="btn btn-sm btn-primary be-tap" disabled={busy !== null} onClick={saveAdjust}>Save</button>
                  <button type="button" className="btn btn-sm btn-link be-tap" onClick={() => setEditing(null)}>Cancel</button>
                </div>
              )}

              {media && (
                <div className="mt-2" data-testid="clip-spec">
                  <div className={{ ok: 'text-success', wait: 'text-secondary', bad: 'text-danger' }[media.tone]}>{media.text}</div>
                  {c.spec && (
                    <details className="mt-1">
                      <summary>Clip spec ({c.spec.source_start} to {c.spec.source_end}, {c.spec.captions.length} captions)</summary>
                      <ol className="mb-1 ps-3">
                        {c.spec.captions.map((k) => <li key={`${k.start_ms}`}>{clipsApi.clock(k.start_ms)} {k.text}</li>)}
                      </ol>
                    </details>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
