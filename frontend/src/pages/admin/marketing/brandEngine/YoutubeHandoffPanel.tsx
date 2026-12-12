import React, { useState } from 'react';
import type { ProducerBrief, YoutubeChannel } from '../../../../services/brandProducerApi';

/**
 * The YouTube half of a delivered brief (BE6.4, BCE-45): the upload checklist from the package and a field to paste
 * the published URL back. The brief shows "On YouTube" only after the server checked the URL is a public video on the
 * brand's channel. Nothing here uploads to YouTube or replies to anything.
 */
export function YoutubeHandoffPanel({ brief, busy, error, onRecord }: {
  brief: ProducerBrief; busy: boolean; error: string | null; onRecord: (b: ProducerBrief, url: string) => void;
}) {
  const [url, setUrl] = useState('');
  if (brief.status === 'published' && brief.youtube_url) {
    return (
      <div className="border-top pt-2 mt-2 small" data-testid="youtube-published">
        <span className="fw-semibold">On YouTube: </span>
        <a href={brief.youtube_url} target="_blank" rel="noopener noreferrer">{brief.youtube_url}</a>
      </div>
    );
  }
  if (brief.status !== 'delivered' || brief.checklist.length === 0) return null;
  return (
    <div className="border-top pt-2 mt-2" data-testid="youtube-handoff">
      <div className="small fw-semibold mb-1">Upload to YouTube</div>
      <ol className="small ps-3 mb-2" data-testid="youtube-checklist">
        {brief.checklist.map((s) => (
          <li key={s.step} className="mb-1">
            {s.step}
            {s.value !== null && <div className="be-body text-break">{s.value}</div>}
          </li>
        ))}
      </ol>
      <div className="d-flex gap-2">
        <input className="form-control form-control-sm" placeholder="Published video link" value={url} aria-label="Published YouTube video link"
          onChange={(e) => setUrl(e.target.value)} data-testid="youtube-url" />
        <button type="button" className="btn btn-primary btn-sm be-tap text-nowrap flex-shrink-0" disabled={busy || !url.trim()} data-testid="youtube-record"
          onClick={() => onRecord(brief, url.trim())}>Record link</button>
      </div>
      {error && <div className="small text-danger mt-1" role="alert" data-testid="youtube-error">{error}</div>}
    </div>
  );
}

/** The brand's YouTube channel. Only the approver can change it; the server says so to anyone else. */
export function YoutubeChannelSetting({ channel, busy, error, onSave }: {
  channel: YoutubeChannel | null; busy: boolean; error: string | null; onSave: (url: string) => void;
}) {
  const [url, setUrl] = useState('');
  return (
    <div className="card be-post mb-2" data-testid="youtube-channel">
      <div className="small">
        <span className="fw-semibold">Brand YouTube channel: </span>
        {channel ? <a href={channel.channel_url} target="_blank" rel="noopener noreferrer">{channel.channel_url}</a> : 'not set yet (links cannot be recorded until it is)'}
      </div>
      <div className="d-flex gap-2 mt-2">
        <input className="form-control form-control-sm" placeholder="https://www.youtube.com/@YourChannel" value={url} aria-label="Brand YouTube channel address"
          onChange={(e) => setUrl(e.target.value)} data-testid="youtube-channel-url" />
        <button type="button" className="btn btn-outline-primary btn-sm be-tap text-nowrap flex-shrink-0" disabled={busy || !url.trim()} data-testid="youtube-channel-save"
          onClick={() => onSave(url.trim())}>Set channel</button>
      </div>
      <div className="small text-secondary mt-1">Only the approver can set this.</div>
      {error && <div className="small text-danger mt-1" role="alert" data-testid="youtube-channel-error">{error}</div>}
    </div>
  );
}
