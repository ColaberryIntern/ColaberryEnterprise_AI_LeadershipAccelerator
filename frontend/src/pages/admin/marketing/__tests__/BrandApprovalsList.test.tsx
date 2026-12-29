/**
 * The Brands page Approvals tab (Ali, 2026-12-29: "Before I could at least see what was about to be posted"). A brand
 * engine post shows its Central post time, the start of its text, what it carries, and both links; any other post is
 * shown exactly as before.
 */
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';
import { MemoryRouter } from 'react-router-dom';
import BrandApprovalsList, { bodyPreview, mediaLabel, slotTimeLabel } from '../BrandApprovalsList';
import type { ContentItem } from '../../../../services/contentComposerApi';

const BRAND = '22222222-2222-4222-8222-222222222222';
const LONG = 'We rebuilt the intake review last Monday. The review used to take five days, and now the agent drafts it while a person approves every step before anything goes out to a customer at all.';

const base = (over: Partial<ContentItem>): ContentItem => ({
  id: 'x', tenant_id: 't', brand_id: BRAND, campaign_id: null, title: 'Post', canonical_body: 'Body', content_type: 'text', status: 'ready_for_review',
  landing_page_id: null, destination_url: null, scheduled_for: null, revision: 3, human_approved: false, metadata: {}, updated_at: '2026-12-29T00:00:00Z', ...over,
});

const brandPost = base({
  id: 'brand-1', title: 'Intake review', canonical_body: LONG, content_type: 'document',
  brand_slot: {
    slot_id: 's-1', brand_id: BRAND, scheduled_for: '2026-12-31T13:45:00Z', state: 'ready_for_review', media_kind: 'carousel', slides: 7,
    thumbnail_url: 'https://media.example/first.png', engine_url: `/admin/marketing/brand-engine?brand=${BRAND}&tab=week`,
  },
});
const plainPost = base({ id: 'plain-1', title: 'Spring newsletter' });

let container: HTMLDivElement;
let root: Root;
beforeEach(() => { container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container); });
afterEach(() => { act(() => root.unmount()); container.remove(); });

function render(items: ContentItem[]) {
  act(() => { root.render(<MemoryRouter><BrandApprovalsList items={items} /></MemoryRouter>); });
}
const links = (el: Element) => Array.from(el.querySelectorAll('a')).map((a) => ({ text: a.textContent, href: a.getAttribute('href') }));

describe('BrandApprovalsList', () => {
  it('a brand engine post shows its Central time, a preview, its media, a thumbnail and both links', () => {
    render([brandPost]);
    const row = container.querySelector('[data-testid="approval-brand-brand-1"]')!;
    expect(row.textContent).toContain('Posts Thu Dec 31, 7:45 AM CT');
    expect(row.textContent).toContain('Carousel, 7 slides');
    expect(row.textContent).toContain(bodyPreview(LONG));
    expect(row.textContent).not.toContain('to a customer at all');
    expect(row.querySelector('img')?.getAttribute('src')).toBe('https://media.example/first.png');
    expect(links(row)).toEqual([
      { text: 'Review and approve', href: '/admin/marketing/composer/brand-1?step=confirm' },
      { text: 'Open in brand engine', href: `/admin/marketing/brand-engine?brand=${BRAND}&tab=week` },
    ]);
  });

  it('any other post is unchanged: title and revision, one link to the review step, no brand details', () => {
    render([plainPost]);
    expect(container.querySelector('[data-testid^="approval-brand-"]')).toBeNull();
    expect(container.textContent).toBe('Spring newsletterrevision 3');
    expect(links(container)).toEqual([{ text: 'Spring newsletter', href: '/admin/marketing/composer/plain-1?step=confirm' }]);
    expect(container.querySelector('img')).toBeNull();
  });

  it('a brand post with no thumbnail and no text still lists, and a missed slot says approvals are closed', () => {
    render([{ ...brandPost, canonical_body: '', brand_slot: { ...brandPost.brand_slot!, thumbnail_url: null, media_kind: 'text', slides: null, state: 'missed' } }]);
    expect(container.querySelector('img')).toBeNull();
    expect(container.textContent).toContain('No text yet');
    expect(container.textContent).toContain('Text');
    expect(container.textContent).toContain('Missed: approvals closed');
  });
});

describe('helpers', () => {
  it('slotTimeLabel is Central across the clock change and null for junk', () => {
    expect(slotTimeLabel('2026-12-31T13:45:00Z')).toBe('Thu Dec 31, 7:45 AM CT');
    expect(slotTimeLabel('2026-07-02T17:15:00Z')).toBe('Thu Jul 2, 12:15 PM CT');
    expect(slotTimeLabel('not a date')).toBeNull();
  });

  it('bodyPreview keeps short text, cuts long text near 140 characters at a word, and flattens line breaks', () => {
    expect(bodyPreview('Short.\n\nTwo lines.')).toBe('Short. Two lines.');
    expect(bodyPreview(null)).toBe('');
    const p = bodyPreview(LONG);
    expect(p.endsWith('...')).toBe(true);
    expect(p.length).toBeLessThanOrEqual(143);
    expect(p.length).toBeGreaterThan(110);
    expect(bodyPreview('x'.repeat(140))).toBe('x'.repeat(140));
  });

  it('mediaLabel names each kind', () => {
    expect(mediaLabel({ media_kind: 'carousel', slides: 1 })).toBe('Carousel, 1 slide');
    expect(mediaLabel({ media_kind: 'carousel', slides: null })).toBe('Carousel');
    expect(mediaLabel({ media_kind: 'image', slides: null })).toBe('Image');
    expect(mediaLabel({ media_kind: 'video', slides: null })).toBe('Video');
    expect(mediaLabel({ media_kind: 'text', slides: null })).toBe('Text');
  });
});
