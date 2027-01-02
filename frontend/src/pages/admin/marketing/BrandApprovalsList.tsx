import React from 'react';
import { Link } from 'react-router-dom';
import type { ContentItem } from '../../../services/contentComposerApi';
import type { BrandSlotSummary } from '../../../services/brandSlotSummary';

/**
 * The Brands page Approvals tab list: every post on this brand waiting for a person.
 *
 * Ali, 2026-12-29: "Before I could at least see what was about to be posted." A brand-engine post (one that carries
 * `brand_slot` from the list API) shows when it will post, in Central, the start of its text, what it carries, a
 * thumbnail when there is one, and two ways in: the composer's review step and the brand engine's week. Any other post
 * shows as it always has: its title and revision, linked to the review step.
 */

export const PREVIEW_CHARS = 140;

/** "Thu Dec 31, 7:45 AM CT": the slot's time in Central. Null for an unreadable instant. */
export function slotTimeLabel(iso: string): string | null {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  const p: Record<string, string> = {};
  for (const part of new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Chicago', weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true,
  }).formatToParts(d)) p[part.type] = part.value;
  return `${p.weekday} ${p.month} ${p.day}, ${p.hour}:${p.minute} ${p.dayPeriod} CT`;
}

/** The first ~140 characters of the post, on one line, cut at a word where one is near. */
export function bodyPreview(body: string | null): string {
  const flat = (body ?? '').replace(/\s+/g, ' ').trim();
  if (flat.length <= PREVIEW_CHARS) return flat;
  const cut = flat.slice(0, PREVIEW_CHARS);
  const space = cut.lastIndexOf(' ');
  return `${(space > PREVIEW_CHARS - 30 ? cut.slice(0, space) : cut).trimEnd()}...`;
}

export function mediaLabel(slot: Pick<BrandSlotSummary, 'media_kind' | 'slides'>): string {
  switch (slot.media_kind) {
    case 'carousel': return slot.slides ? `Carousel, ${slot.slides} slide${slot.slides === 1 ? '' : 's'}` : 'Carousel';
    case 'image': return 'Image';
    case 'video': return 'Video';
    case 'document': return 'Document';
    default: return 'Text';
  }
}

const reviewUrl = (id: string) => `/admin/marketing/composer/${id}?step=confirm`;

function BrandItem({ it, slot }: { it: ContentItem; slot: BrandSlotSummary }) {
  const when = slotTimeLabel(slot.scheduled_for);
  return (
    <li className="d-flex gap-3 py-2 border-bottom" data-testid={`approval-brand-${it.id}`}>
      {slot.thumbnail_url && (
        <img src={slot.thumbnail_url} alt="" width={56} height={56} className="rounded border flex-shrink-0" style={{ objectFit: 'cover' }} loading="lazy" />
      )}
      <div className="flex-grow-1" style={{ minWidth: 0 }}>
        <div className="d-flex flex-wrap align-items-baseline gap-2">
          <span className="fw-semibold">{when ? `Posts ${when}` : 'Post time unknown'}</span>
          <span className="badge bg-light text-dark border">{mediaLabel(slot)}</span>
          {slot.state === 'missed' && <span className="badge bg-warning text-dark">Missed: approvals closed</span>}
        </div>
        <p className="small text-muted mb-1">{bodyPreview(it.canonical_body) || <em>No text yet</em>}</p>
        <div className="d-flex flex-wrap gap-3 small">
          <Link to={reviewUrl(it.id)}>Review and approve</Link>
          <Link to={slot.engine_url}>Open in brand engine</Link>
        </div>
      </div>
    </li>
  );
}

export default function BrandApprovalsList({ items }: { items: ContentItem[] }) {
  return (
    <ul className="list-unstyled mb-0">
      {items.map((it) => (it.brand_slot ? <BrandItem key={it.id} it={it} slot={it.brand_slot} /> : (
        <li key={it.id} className="d-flex align-items-center gap-2 py-1 border-bottom">
          <Link to={reviewUrl(it.id)} className="flex-grow-1 text-truncate">
            {it.title || 'Untitled post'}
          </Link>
          <span className="small text-muted">revision {it.revision}</span>
        </li>
      )))}
    </ul>
  );
}
