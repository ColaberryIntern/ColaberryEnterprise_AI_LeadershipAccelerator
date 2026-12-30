import React, { useState } from 'react';
import type { QueueMedia, QueueSlot } from '../../../../services/brandEngineApi';
import { allowedFor, centralParts, centralToIso, centralWhen, formatLabel, pillFor, pillarLabel } from './queueView';

/**
 * One slot on the Brand engine page (BE2.2): when it goes out (Central), its pillar and format, the
 * status, the full text, a media preview, and Approve / Edit / Move / Skip. The card only collects
 * input; the page runs the call and swaps in the slot the server returns.
 */

export type QueueAction =
  | { kind: 'approve'; allowLink?: boolean }
  | { kind: 'edit'; body: string }
  | { kind: 'move'; scheduledFor: string }
  | { kind: 'skip' };

interface Props {
  slot: QueueSlot;
  sentBack: boolean;
  busy: boolean;
  error: string | null;
  /** The last approval was refused only because of where the link is: offer to approve it with the link (BE7.1). */
  linkRefused?: boolean;
  onAction: (slot: QueueSlot, action: QueueAction) => Promise<boolean>;
}

const TONE: Record<string, string> = { ok: 'bg-success-subtle text-success-emphasis', warn: 'bg-warning-subtle text-warning-emphasis', info: 'bg-primary-subtle text-primary-emphasis', bad: 'bg-danger-subtle text-danger-emphasis', muted: 'bg-light text-secondary' };

function MediaPreview({ media }: { media: QueueMedia[] }) {
  if (media.length === 0) return null;
  return (
    <div className="be-media mt-2" data-testid="post-media">
      {media.map((m) => {
        const alt = m.alt_text ?? '';
        if (m.url && m.mime_type.startsWith('image/')) return <img key={m.position} src={m.url} alt={alt} loading="lazy" className="rounded border" />;
        if (m.url && m.mime_type.startsWith('video/')) return <video key={m.position} src={m.url} controls preload="metadata" className="rounded border" aria-label={alt || 'Video'} />;
        const kind = m.mime_type === 'application/pdf' ? 'PDF document' : 'Attachment';
        return m.url
          ? <a key={m.position} href={m.url} target="_blank" rel="noopener noreferrer" className="be-file rounded border small">{kind}{alt ? `: ${alt}` : ''}</a>
          : <span key={m.position} className="be-file rounded border small text-secondary">{kind} (no preview){alt ? `: ${alt}` : ''}</span>;
      })}
    </div>
  );
}

export default function QueuePostCard({ slot, sentBack, busy, error, linkRefused = false, onAction }: Props) {
  const [mode, setMode] = useState<'idle' | 'edit' | 'move' | 'skip'>('idle');
  const [body, setBody] = useState('');
  const [when, setWhen] = useState({ date: '', time: '' });
  const [inputError, setInputError] = useState<string | null>(null);
  const allowed = allowedFor(slot);
  const pill = pillFor(slot, sentBack);
  const item = slot.item;

  const start = (m: 'edit' | 'move' | 'skip') => {
    setInputError(null);
    if (m === 'edit') setBody(item?.body ?? '');
    if (m === 'move') setWhen(centralParts(slot.scheduled_for));
    setMode(m);
  };
  const finish = async (action: QueueAction) => { if (await onAction(slot, action)) setMode('idle'); };
  const saveMove = () => {
    const iso = centralToIso(when.date, when.time);
    if (!iso) { setInputError('That time does not exist in Central Time (the clock skips it). Pick another.'); return; }
    finish({ kind: 'move', scheduledFor: iso });
  };

  return (
    <article className="be-post border rounded-3 mb-3 bg-white" data-testid={`queue-post-${slot.id}`} aria-busy={busy}>
      <div className="d-flex justify-content-between align-items-start gap-2 small text-secondary mb-2">
        <span>{centralWhen(slot.scheduled_for)} · {pillarLabel(slot.pillar)} · {formatLabel(slot.format)}</span>
        <span className={`badge rounded-pill be-pill ${TONE[pill.tone]}`} data-testid="post-status">{pill.text}</span>
      </div>

      {item ? (
        <>
          {item.title && <div className="fw-semibold mb-1">{item.title}</div>}
          {mode === 'edit' ? (
            <div>
              <label className="visually-hidden" htmlFor={`be-body-${slot.id}`}>Post text</label>
              <textarea id={`be-body-${slot.id}`} className="form-control" rows={8} maxLength={3000} value={body} onChange={(e) => setBody(e.target.value)} disabled={busy} />
              <div className="form-text">Saving sends the post back for approval.</div>
            </div>
          ) : (
            <div className="be-body" data-testid="post-body">{item.body ?? ''}</div>
          )}
          {item.review_refusal && (
            <div className="alert alert-warning py-1 px-2 small mt-2 mb-0" role="status" data-testid="post-review-refusal">
              Not in the approvals list yet: {item.review_refusal.message}
            </div>
          )}
          <MediaPreview media={item.media ?? []} />
        </>
      ) : (
        <div className="text-secondary small" data-testid="post-empty">{slot.state === 'skipped' ? 'Skipped: nothing goes out in this slot.' : 'No post yet for this slot.'}</div>
      )}

      {mode === 'move' && (
        <div className="row g-2 mt-2">
          <div className="col-7"><label className="form-label small mb-0" htmlFor={`be-date-${slot.id}`}>Date</label>
            <input id={`be-date-${slot.id}`} type="date" className="form-control form-control-sm be-tap" value={when.date} onChange={(e) => setWhen({ ...when, date: e.target.value })} disabled={busy} /></div>
          <div className="col-5"><label className="form-label small mb-0" htmlFor={`be-time-${slot.id}`}>Time (CT)</label>
            <input id={`be-time-${slot.id}`} type="time" className="form-control form-control-sm be-tap" value={when.time} onChange={(e) => setWhen({ ...when, time: e.target.value })} disabled={busy} /></div>
          {item && (slot.state === 'scheduled' || slot.state === 'approved') && <div className="form-text">Moving it takes it out of the queue until you approve it again.</div>}
        </div>
      )}

      {mode === 'skip' && <div className="small mt-2" role="status">Skip this slot? The post is taken out of the queue and nothing goes out.</div>}

      {(inputError || error) && <div className="text-danger small mt-2" role="alert" data-testid="post-error">{inputError ?? error}</div>}

      {linkRefused && mode === 'idle' && (
        <button type="button" className="btn btn-outline-primary be-tap mt-2" data-action="approve-with-link" disabled={busy || !allowed.approve} onClick={() => finish({ kind: 'approve', allowLink: true })}>Approve with the link</button>
      )}

      <div className="be-acts d-flex gap-2 mt-3">
        {mode === 'idle' && <>
          <button type="button" className="btn btn-primary" data-action="approve" disabled={busy || !allowed.approve} onClick={() => finish({ kind: 'approve' })}>Approve</button>
          <button type="button" className="btn btn-outline-secondary" data-action="edit" disabled={busy || !allowed.edit} onClick={() => start('edit')}>Edit</button>
          <button type="button" className="btn btn-outline-secondary" data-action="move" disabled={busy || !allowed.move} onClick={() => start('move')}>Move</button>
          <button type="button" className="btn btn-outline-secondary" data-action="skip" disabled={busy || !allowed.skip} onClick={() => start('skip')}>Skip</button>
        </>}
        {mode === 'edit' && <>
          <button type="button" className="btn btn-primary" data-action="save-edit" disabled={busy || !body.trim()} onClick={() => finish({ kind: 'edit', body })}>Save</button>
          <button type="button" className="btn btn-outline-secondary" data-action="cancel" disabled={busy} onClick={() => setMode('idle')}>Cancel</button>
        </>}
        {mode === 'move' && <>
          <button type="button" className="btn btn-primary" data-action="save-move" disabled={busy || !when.date || !when.time} onClick={saveMove}>Move</button>
          <button type="button" className="btn btn-outline-secondary" data-action="cancel" disabled={busy} onClick={() => setMode('idle')}>Cancel</button>
        </>}
        {mode === 'skip' && <>
          <button type="button" className="btn btn-danger" data-action="confirm-skip" disabled={busy} onClick={() => finish({ kind: 'skip' })}>Yes, skip</button>
          <button type="button" className="btn btn-outline-secondary" data-action="cancel" disabled={busy} onClick={() => setMode('idle')}>Keep it</button>
        </>}
      </div>
      {item && <a className="small d-inline-flex align-items-center be-tap mt-1" href={`/admin/marketing/composer/${item.id}`}>Open in the full editor</a>}
    </article>
  );
}
