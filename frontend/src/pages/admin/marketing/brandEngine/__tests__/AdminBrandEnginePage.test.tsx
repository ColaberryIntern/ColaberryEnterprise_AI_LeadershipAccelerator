import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import AdminBrandEnginePage from '../AdminBrandEnginePage';
import * as queueModule from '../../../../../services/brandEngineApi';
import * as brandModule from '../../../../../services/adminBrandApi';

/** BE2.2: the Brand engine page. Each action calls the BE2.1 route and shows the slot the server answers with. */

jest.mock('../../../../../services/brandEngineApi', () => ({ getWeek: jest.fn(), approve: jest.fn(), edit: jest.fn(), reschedule: jest.fn(), skip: jest.fn(), profileLink: jest.fn() }));
jest.mock('../../../../../services/adminBrandApi', () => ({ listBrands: jest.fn() }));
jest.mock('../ResultsPanel', () => ({ __esModule: true, default: ({ brandId }: { brandId: string }) => <div data-testid="results-for">{brandId}</div> }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const q = queueModule as jest.Mocked<typeof queueModule>;
const b = brandModule as jest.Mocked<typeof brandModule>;
const BRAND = '280162e1-3e36-434a-a23c-342545777e1b';

const S = (id: string, over: Partial<queueModule.QueueSlot> = {}): queueModule.QueueSlot => ({
  id, local_date: '2026-12-11', slot_key: 'am', scheduled_for: '2026-12-11T13:45:00.000Z', pillar: 'build_log', format: 'multi_image', state: 'drafted',
  item: { id: `i-${id}`, status: 'draft', revision: 2, title: null, body: `Body of ${id}`, scheduled_for: null, media: [{ url: 'https://m.example/a.png', mime_type: 'image/png', alt_text: 'Before', position: 0 }] },
  ...over,
});
const week = (slots: queueModule.QueueSlot[]): queueModule.QueueWeek => ({ brand_id: BRAND, week_start: '2026-12-07', today: '2026-12-11', today_slots: slots.filter((s) => s.local_date === '2026-12-11'), week: slots });

let host: HTMLDivElement;
let root: Root;
const flush = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const $ = (sel: string) => host.querySelector(sel) as HTMLElement | null;
const click = async (el: Element | null) => { if (!el) throw new Error('missing element'); await act(async () => { (el as HTMLElement).click(); }); await flush(); };
function typeInto(el: HTMLTextAreaElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!;
  act(() => { setter.call(el, value); el.dispatchEvent(new Event('input', { bubbles: true })); });
}
async function mount(url = `/admin/marketing/brand-engine?brand=${BRAND}`) {
  await act(async () => { root.render(<MemoryRouter initialEntries={[url]}><AdminBrandEnginePage /></MemoryRouter>); });
  await flush();
}
const err = (status: number, data: Record<string, unknown>) => Object.assign(new Error('x'), { response: { status, data } });

beforeEach(() => {
  jest.resetAllMocks();
  b.listBrands.mockResolvedValue({ brands: [{ id: BRAND, name: 'The Workflow Architect' } as brandModule.Brand], scope_mode: 'scoped' });
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => { act(() => root.unmount()); host.remove(); });

describe('BE2.2 Brand engine page', () => {
  it('shows today\'s posts with time in Central, full text, the media preview and the brand name', async () => {
    q.getWeek.mockResolvedValue(week([S('a'), S('b', { slot_key: 'pm', scheduled_for: '2026-12-11T18:15:00.000Z' })]));
    await mount();
    expect(q.getWeek).toHaveBeenCalledWith(BRAND, undefined);
    expect($('h1')?.textContent).toBe('The Workflow Architect');
    const card = $('[data-testid="queue-post-a"]')!;
    expect(card.textContent).toContain('Fri 7:45 AM CT · Build log · Multi image');
    expect(card.querySelector('[data-testid="post-body"]')?.textContent).toBe('Body of a');
    expect(card.querySelector('img')?.getAttribute('alt')).toBe('Before');
    expect($('[data-testid="queue-post-b"]')?.textContent).toContain('Fri 12:15 PM CT');
  });

  it('a post refused at the shared approvals list says why; one that went through says nothing', async () => {
    const refused = S('a');
    refused.item = { ...refused.item!, review_refusal: { error_class: 'ValidationFailed', message: 'Validation failed: 1 blocking problem across platform variants.' } };
    q.getWeek.mockResolvedValue(week([refused, S('b', { slot_key: 'pm', scheduled_for: '2026-12-11T18:15:00.000Z' })]));
    await mount();
    expect($('[data-testid="queue-post-a"] [data-testid="post-review-refusal"]')?.textContent).toBe('Not in the approvals list yet: Validation failed: 1 blocking problem across platform variants.');
    expect($('[data-testid="queue-post-b"] [data-testid="post-review-refusal"]')).toBeNull();
  });

  it('the shared approvals list link (?tab=week) opens the Week tab', async () => {
    q.getWeek.mockResolvedValue(week([S('a')]));
    await mount(`/admin/marketing/brand-engine?brand=${BRAND}&tab=week`);
    expect($('[data-tab="week"]')?.getAttribute('aria-selected')).toBe('true');
  });

  it('BE7.3: the Monday email\'s link opens Results; an unknown tab opens Today', async () => {
    q.getWeek.mockResolvedValue(week([S('a')]));
    await mount(`/admin/marketing/brand-engine?brand=${BRAND}&tab=results`);
    expect($('[data-testid="results-for"]')?.textContent).toBe(BRAND);
    expect($('[data-tab="results"]')?.getAttribute('aria-selected')).toBe('true');
    act(() => root.unmount());
    root = createRoot(host);
    await mount(`/admin/marketing/brand-engine?brand=${BRAND}&tab=nope`);
    expect($('[data-testid="today-panel"]')).not.toBeNull();
    await click($('[data-tab="results"]'));
    expect($('[data-testid="results-for"]')).not.toBeNull();
  });

  it('Approve sends the revision on screen and shows the state the server answers with', async () => {
    q.getWeek.mockResolvedValue(week([S('a')]));
    q.approve.mockResolvedValue({ slot: { ...S('a', { state: 'scheduled' }), item: { ...S('a').item!, status: 'scheduled', media: undefined } }, already: false });
    await mount();
    await click($('[data-testid="queue-post-a"] [data-action="approve"]'));
    expect(q.approve).toHaveBeenCalledWith(BRAND, 'a', 2);
    expect($('[data-testid="queue-post-a"] [data-testid="post-status"]')?.textContent).toBe('Approved and queued');
    expect($('[data-testid="queue-post-a"] img')).not.toBeNull(); // the media shown before stays
  });

  it('BE7.1: a post refused for its link offers "Approve with the link", and only then sends the override', async () => {
    q.getWeek.mockResolvedValue(week([S('a'), S('b')]));
    q.approve.mockRejectedValueOnce(err(409, { error: 'Only offer posts carry a link. Remove https://x.example/y, or approve the post with the link.', error_class: 'LinkPlacement' }))
      .mockResolvedValueOnce({ slot: S('a', { state: 'scheduled' }), already: false });
    await mount();
    expect($('[data-action="approve-with-link"]')).toBeNull();
    await click($('[data-testid="queue-post-a"] [data-action="approve"]'));
    expect($('[data-testid="queue-post-a"] [data-testid="post-error"]')?.textContent).toContain('Only offer posts carry a link');
    expect($('[data-testid="queue-post-b"] [data-action="approve-with-link"]')).toBeNull();
    await click($('[data-testid="queue-post-a"] [data-action="approve-with-link"]'));
    expect(q.approve).toHaveBeenLastCalledWith(BRAND, 'a', 2, true);
    expect($('[data-testid="queue-post-a"] [data-testid="post-status"]')?.textContent).toBe('Approved and queued');
    expect($('[data-action="approve-with-link"]')).toBeNull();
  });

  it('BE7.1: any other refusal does not offer the override', async () => {
    q.getWeek.mockResolvedValue(week([S('a')]));
    q.approve.mockRejectedValueOnce(err(409, { error: 'Validation failed', error_class: 'ValidationFailed' }));
    await mount();
    await click($('[data-testid="queue-post-a"] [data-action="approve"]'));
    expect($('[data-action="approve-with-link"]')).toBeNull();
  });

  it('BE7.1: This week shows the profile link on request, and says so when it cannot', async () => {
    q.getWeek.mockResolvedValue(week([S('a')]));
    q.profileLink.mockRejectedValueOnce(err(409, { error: 'No tracked link could be made', error_class: 'TrackedLinkError' }))
      .mockResolvedValueOnce({ url: 'https://enterprise.colaberry.ai/r/PRFL2345', destination: 'https://enterprise.colaberry.ai/split-the-work', clicks: 1 });
    await mount();
    await click($('[data-tab="week"]'));
    expect(q.profileLink).not.toHaveBeenCalled();
    await click($('[data-action="profile-link"]'));
    expect($('[data-testid="profile-link"] [role="alert"]')?.textContent).toContain('No tracked link could be made');
    await click($('[data-action="profile-link"]'));
    expect($('[data-testid="profile-link-url"]')?.textContent).toBe('https://enterprise.colaberry.ai/r/PRFL2345');
    expect($('[data-testid="profile-link"]')?.textContent).toContain('1 click');
  });

  it('approve, then edit: the post says it needs approval again', async () => {
    q.getWeek.mockResolvedValue(week([S('a')]));
    q.approve.mockResolvedValue({ slot: S('a', { state: 'scheduled' }), already: false });
    q.edit.mockResolvedValue({ slot: S('a', { state: 'drafted', item: { ...S('a').item!, revision: 3, body: 'New text' } }), invalidated: true, composer_url: '/admin/marketing/composer/i-a' });
    await mount();
    await click($('[data-testid="queue-post-a"] [data-action="approve"]'));
    await click($('[data-testid="queue-post-a"] [data-action="edit"]'));
    typeInto($('[data-testid="queue-post-a"] textarea') as HTMLTextAreaElement, 'New text');
    await click($('[data-testid="queue-post-a"] [data-action="save-edit"]'));
    expect(q.edit).toHaveBeenCalledWith(BRAND, 'a', 2, 'New text');
    expect($('[data-testid="queue-post-a"] [data-testid="post-status"]')?.textContent).toBe('Needs approval again');
    expect($('[data-testid="queue-post-a"] [data-testid="post-body"]')?.textContent).toBe('New text');
  });

  it('Move sends the typed Central time with its offset; Skip asks first, then frees the slot', async () => {
    q.getWeek.mockResolvedValue(week([S('a')]));
    q.reschedule.mockResolvedValue({ slot: S('a', { scheduled_for: '2026-12-11T14:45:00.000Z' }) });
    q.skip.mockResolvedValue({ slot: S('a', { state: 'skipped', item: null }), already: false });
    await mount();
    await click($('[data-testid="queue-post-a"] [data-action="move"]'));
    const time = $('[data-testid="queue-post-a"] input[type="time"]') as HTMLInputElement;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    act(() => { setter.call(time, '08:45'); time.dispatchEvent(new Event('input', { bubbles: true })); });
    await click($('[data-testid="queue-post-a"] [data-action="save-move"]'));
    expect(q.reschedule).toHaveBeenCalledWith(BRAND, 'a', 2, '2026-12-11T08:45:00-06:00');
    await click($('[data-testid="queue-post-a"] [data-action="skip"]'));
    expect(q.skip).not.toHaveBeenCalled();
    await click($('[data-testid="queue-post-a"] [data-action="confirm-skip"]'));
    expect(q.skip).toHaveBeenCalledWith(BRAND, 'a');
    expect($('[data-testid="queue-post-a"] [data-testid="post-empty"]')?.textContent).toContain('Skipped');
  });

  it('a post moved to another day leaves Today at once and shows on its new day in This week', async () => {
    q.getWeek.mockResolvedValue(week([S('a'), S('b', { slot_key: 'pm' })]));
    q.reschedule.mockResolvedValue({ slot: S('a', { local_date: '2026-12-12', scheduled_for: '2026-12-12T14:45:00.000Z' }) });
    await mount();
    await click($('[data-testid="queue-post-a"] [data-action="move"]'));
    const date = $('[data-testid="queue-post-a"] input[type="date"]') as HTMLInputElement;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    act(() => { setter.call(date, '2026-12-12'); date.dispatchEvent(new Event('input', { bubbles: true })); });
    await click($('[data-testid="queue-post-a"] [data-action="save-move"]'));
    expect($('[data-testid="today-panel"] [data-testid="queue-post-a"]')).toBeNull();
    expect($('[data-testid="today-panel"] [data-testid="queue-post-b"]')).not.toBeNull();
    expect($('[data-tab="today"]')?.textContent).toBe('Today (1)');
    await click($('[data-tab="week"]'));
    expect($('[data-testid="week-day-2026-12-12"] [data-testid="week-slot-a"]')).not.toBeNull();
  });

  it('a stale revision shows the server text and reloads the week so the next tap is on the current post', async () => {
    q.getWeek.mockResolvedValueOnce(week([S('a')])).mockResolvedValueOnce(week([S('a', { item: { ...S('a').item!, revision: 3, body: 'Changed elsewhere' } })]));
    q.approve.mockRejectedValue(err(409, { error: 'You approved revision 2; the post is now revision 3. Reload and look again.', error_class: 'StaleRevision' }));
    await mount();
    await click($('[data-testid="queue-post-a"] [data-action="approve"]'));
    expect($('[data-testid="queue-post-a"] [data-testid="post-error"]')?.textContent).toContain('now revision 3');
    expect(q.getWeek).toHaveBeenCalledTimes(2);
    expect($('[data-testid="queue-post-a"] [data-testid="post-body"]')?.textContent).toBe('Changed elsewhere');
  });

  it('BE2.5 BREAK: a session that expired mid-use leaves the post exactly as it was, says so, and is not retried', async () => {
    // The shared api interceptor clears the token and goes to /admin/login on any 401; this is
    // what the page shows in the moment before that, and it must never look approved.
    q.getWeek.mockResolvedValue(week([S('a')]));
    q.approve.mockRejectedValue(err(401, { error: 'Session expired' }));
    await mount();
    const before = $('[data-testid="queue-post-a"] [data-testid="post-status"]')?.textContent;
    await click($('[data-testid="queue-post-a"] [data-action="approve"]'));
    expect($('[data-testid="queue-post-a"] [data-testid="post-status"]')?.textContent).toBe(before);
    expect($('[data-testid="queue-post-a"] [data-testid="post-error"]')?.textContent).toBe('Session expired');
    expect(q.approve).toHaveBeenCalledTimes(1);
    expect(q.getWeek).toHaveBeenCalledTimes(1);
    expect($('[data-testid="queue-post-a"] [data-action="approve"]')?.hasAttribute('disabled')).toBe(false);
  });

  it('tells "no program", "switched off", "not the approver" and "could not load" apart, with Try again on the last', async () => {
    q.getWeek.mockRejectedValueOnce(err(404, { error: 'This brand has no content program', error_class: 'NoProgram' }));
    await mount();
    expect($('[data-testid="brand-engine-empty"]')).not.toBeNull();
    act(() => root.unmount()); root = createRoot(host);
    q.getWeek.mockRejectedValueOnce(err(404, { error: 'Not found' }));
    await mount();
    expect($('[data-testid="brand-engine-off"]')).not.toBeNull();
    act(() => root.unmount()); root = createRoot(host);
    q.getWeek.mockRejectedValueOnce(err(403, { error: 'Only the approver of this brand can use its queue' }));
    await mount();
    expect($('[data-testid="brand-engine-not-approver"]')?.textContent).toContain("Only this brand's approver");
    expect($('[data-testid="brand-engine-error"]')).toBeNull();
    act(() => root.unmount()); root = createRoot(host);
    q.getWeek.mockRejectedValueOnce(err(500, {})).mockResolvedValueOnce(week([S('a')]));
    await mount();
    expect($('[data-testid="brand-engine-error"]')).not.toBeNull();
    await click($('[data-testid="brand-engine-error"] button'));
    expect($('[data-testid="queue-post-a"]')).not.toBeNull();
  });

  it('This week shows seven days, an empty day says so, and a tapped slot opens as a full card', async () => {
    q.getWeek.mockResolvedValue(week([S('a'), S('m', { local_date: '2026-12-07', scheduled_for: '2026-12-07T13:45:00.000Z' })]));
    await mount();
    await click($('[data-tab="week"]'));
    expect(host.querySelectorAll('[data-testid^="week-day-"]')).toHaveLength(7);
    expect($('[data-testid="week-day-2026-12-08"]')?.textContent).toContain('Nothing planned');
    await click($('[data-testid="week-slot-m"]'));
    expect($('[data-testid="queue-post-m"]')).not.toBeNull();
  });

  it('with no brand chosen it lists the brands to pick from', async () => {
    await mount('/admin/marketing/brand-engine');
    expect(q.getWeek).not.toHaveBeenCalled();
    expect(host.textContent).toContain('The Workflow Architect');
  });
});
