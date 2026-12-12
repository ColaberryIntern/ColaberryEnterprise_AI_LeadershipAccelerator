import React, { useCallback, useEffect, useRef, useState } from 'react';
import * as videosApi from '../../../../services/brandVideosApi';
import type { Facets, TranscriptState, Video } from '../../../../services/brandVideosApi';
import { errorText } from './queueView';
import ClipReview from './ClipReview';

/**
 * Videos (BE5.1, BCE-10): the brand's video library on the phone. Paste one or many links, upload an MP4,
 * pull in Monday recordings, and tag by business problem, audience and session. Adding a link that is
 * already here changes nothing but its tags; the same paste twice adds nothing the second time.
 *
 * Transcripts (BE5.2): each card says where its transcript stands and offers the one button it needs. Asking only
 * queues it; the BrandTranscripts job does the work, so Refresh shows the result.
 *
 * Clips (BE5.3): a transcribed video offers Clips, which opens its clip review (ClipReview.tsx).
 */

export default function VideosPanel({ brandId }: { brandId: string }) {
  const [videos, setVideos] = useState<Video[] | null>(null);
  const [transcripts, setTranscripts] = useState<Record<string, TranscriptState>>({});
  const [loadError, setLoadError] = useState<string | null>(null);
  const [links, setLinks] = useState('');
  const [facets, setFacets] = useState<Facets>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [clipsFor, setClipsFor] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const refresh = useCallback(async () => {
    try {
      // Transcript states are a second, optional read: if they fail the videos still show.
      const [list, states] = await Promise.all([videosApi.listVideos(brandId), videosApi.listTranscripts(brandId).catch(() => null)]);
      setVideos(list);
      if (states) setTranscripts(Object.fromEntries(states.map((t) => [t.video_id, t])));
      setLoadError(null);
    } catch (err) { setLoadError(errorText(err, 'Could not load your videos.')); }
  }, [brandId]);
  useEffect(() => { setVideos(null); refresh(); }, [refresh]);

  async function run(key: string, fn: () => Promise<string>): Promise<boolean> {
    setBusy(key); setError(null); setNotice(null);
    try { setNotice(await fn()); await refresh(); return true; }
    catch (err) { setError(errorText(err, 'That did not save. Try again.')); return false; }
    finally { setBusy(null); }
  }

  const addLinks = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!links.trim()) return;
    const ok = await run('links', async () => {
      const r = await videosApi.addLinks(brandId, links, facets);
      const bad = r.invalid.map((i) => `line ${i.line}: ${i.reason}`).join(' ');
      return `Added ${r.created}, already here ${r.already}.${bad ? ` Not added: ${bad}` : ''}`;
    });
    if (ok) setLinks('');
  };

  const onFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const problem = videosApi.fileProblem(file);
    if (problem) { setNotice(null); setError(problem); return; }
    const title = (file.name || 'Video').replace(/\.mp4$/i, '').slice(0, 300) || 'Video';
    await run('upload', async () => ((await videosApi.uploadVideo(brandId, file, title.length < 3 ? `Video ${title}` : title, facets)).reused
      ? 'That video was already in the library.' : 'Video uploaded.'));
  };

  const recordings = () => run('recordings', async () => {
    const r = await videosApi.linkRecordings(brandId);
    return r.created + r.already === 0 ? 'No Monday recordings with a link in the last 12 weeks.' : `Monday recordings: added ${r.created}, already here ${r.already}.`;
  });

  const transcribe = (v: Video, action: 'transcribe' | 'retry') => run(`t:${v.id}`, async () => {
    if (action === 'retry') await videosApi.retryTranscript(brandId, v.id);
    else await videosApi.requestTranscript(brandId, v.id);
    return `Transcript queued for "${v.title}". It runs within 10 minutes.`;
  });

  const facet = (k: keyof Facets, label: string, hint: string) => (
    <div className="col">
      <label htmlFor={`be-video-${k}`} className="form-label small fw-semibold mb-1">{label}</label>
      <input id={`be-video-${k}`} className="form-control form-control-sm" maxLength={videosApi.FACET_MAX} placeholder={hint}
        value={facets[k] ?? ''} onChange={(e) => setFacets((f) => ({ ...f, [k]: e.target.value }))} />
    </div>
  );

  return (
    <section role="tabpanel" data-testid="videos-panel">
      <form onSubmit={addLinks} className="mb-3">
        <label htmlFor="be-video-links" className="form-label small fw-semibold mb-1">Video links (one per line, up to {videosApi.BULK_MAX})</label>
        <textarea id="be-video-links" className="form-control mb-2" rows={3} value={links} onChange={(e) => setLinks(e.target.value)}
          placeholder="https://youtu.be/…" />
        <div className="row g-2 mb-2">
          {facet('problem', 'Business problem', 'month-end close')}
          {facet('audience', 'Audience', 'cfo')}
          {facet('session', 'Session', '2026-12-14')}
        </div>
        <div className="d-flex gap-2 flex-wrap">
          <button type="submit" className="btn btn-primary be-tap flex-fill" disabled={!links.trim() || busy !== null}>
            {busy === 'links' ? 'Adding…' : 'Add links'}
          </button>
          <button type="button" className="btn btn-outline-primary be-tap flex-fill" disabled={busy !== null} onClick={() => fileRef.current?.click()}>
            {busy === 'upload' ? 'Uploading…' : 'Upload MP4'}
          </button>
          <button type="button" className="btn btn-outline-secondary be-tap flex-fill" disabled={busy !== null} onClick={recordings}>
            {busy === 'recordings' ? 'Linking…' : 'Monday recordings'}
          </button>
          <input ref={fileRef} type="file" accept="video/mp4" className="d-none" data-testid="video-file-input" onChange={onFile} />
        </div>
      </form>

      {notice && <div className="alert alert-success small py-2" role="status" data-testid="videos-notice">{notice}</div>}
      {error && <div className="alert alert-danger small py-2" role="alert">{error}</div>}
      {loadError && (
        <div className="alert alert-danger small d-flex align-items-center gap-2" role="alert">
          <span>{loadError}</span>
          <button type="button" className="btn btn-sm btn-outline-dark ms-auto be-tap" onClick={refresh}>Try again</button>
        </div>
      )}
      {videos === null && !loadError && <div className="text-secondary small" role="status">Loading your videos…</div>}
      {videos?.length === 0 && <p className="text-secondary small">No videos yet. Paste links or upload an MP4; tag them so posts can point to the right one.</p>}

      <div className="d-grid gap-2">
        {(videos ?? []).map((v) => (
          <article key={v.id} className="card be-post" data-testid="video-card">
            <div className="d-flex justify-content-between gap-2 small text-secondary mb-1">
              <span>{v.source === 'upload' ? 'Uploaded' : v.source}{v.duration_ms != null ? ` · ${videosApi.duration(v.duration_ms)}` : ''}</span>
              {v.live_session_id && <span className="badge bg-info text-dark">Monday session</span>}
            </div>
            <div className="fw-semibold be-body">
              {v.url ? <a href={v.url} target="_blank" rel="noopener noreferrer">{v.title}</a> : v.title}
            </div>
            {(v.problem.length + v.audience.length + v.session.length) > 0 && (
              <div className="d-flex flex-wrap gap-1 mt-2">
                {v.problem.map((t) => <span key={`p${t}`} className="badge text-bg-light border">Problem: {t}</span>)}
                {v.audience.map((t) => <span key={`a${t}`} className="badge text-bg-light border">Audience: {t}</span>)}
                {v.session.map((t) => <span key={`s${t}`} className="badge text-bg-light border">Session: {t}</span>)}
              </div>
            )}
            {(() => {
              const line = videosApi.transcriptLine(transcripts[v.id], v);
              const tone = { ok: 'text-success', wait: 'text-secondary', bad: 'text-danger', muted: 'text-secondary' }[line.tone];
              return (
                <div className="d-flex align-items-center gap-2 mt-2 small" data-testid="transcript-line">
                  <span className={tone}>{line.text}</span>
                  {line.action && (
                    <button type="button" className="btn btn-sm btn-outline-primary be-tap ms-auto" disabled={busy !== null}
                      onClick={() => transcribe(v, line.action as 'transcribe' | 'retry')}>
                      {busy === `t:${v.id}` ? 'Queuing…' : line.action === 'retry' ? 'Retry transcript' : 'Transcribe'}
                    </button>
                  )}
                  {transcripts[v.id]?.status === 'done' && (
                    <button type="button" className="btn btn-sm btn-outline-primary be-tap ms-auto" aria-expanded={clipsFor === v.id}
                      onClick={() => setClipsFor(clipsFor === v.id ? null : v.id)}>
                      {clipsFor === v.id ? 'Hide clips' : 'Clips'}
                    </button>
                  )}
                </div>
              );
            })()}
            {clipsFor === v.id && <ClipReview brandId={brandId} videoId={v.id} url={v.url} durationS={transcripts[v.id]?.duration_s ?? null} />}
          </article>
        ))}
      </div>
    </section>
  );
}
