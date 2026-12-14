import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import AdminBrandProducerPage from '../AdminBrandProducerPage';
import * as producerModule from '../../../../../services/brandProducerApi';

/** BE6.2: the producer page. Briefs to film, attach a master by upload or link; no approve or publish control anywhere. */

jest.mock('../../../../../services/brandProducerApi', () => ({
  listProducerBrands: jest.fn(), listProducerBriefs: jest.fn(), deliverMaster: jest.fn(), uploadMaster: jest.fn(),
  getYoutubeChannel: jest.fn(), setYoutubeChannel: jest.fn(), recordYoutubeUrl: jest.fn(),
  crossPostSentence: jest.requireActual('../../../../../services/brandProducerApi').crossPostSentence,
}));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const p = producerModule as jest.Mocked<typeof producerModule>;
const BRAND = '280162e1-3e36-434a-a23c-342545777e1b';

const B = (id: string, over: Partial<producerModule.ProducerBrief> = {}): producerModule.ProducerBrief => ({
  id, local_date: '2026-12-15', slot_key: 'pm', series_name: 'Build clips', host: 'real', format: 'short', script_kind: 'outline',
  script: 'Open on the invoice pile.', hook: 'Invoices pile up before month end', on_screen_text: ['Month end'], length_s_min: 30, length_s_max: 60,
  aspect_ratio: '9:16', next_step: 'Join the Monday build', source_links: [], due_date: '2026-12-14', disclosure_line: null, status: 'ready',
  master_asset_id: null, delivered_at: null, package: null, checklist: [], youtube_url: null, ...over,
});

let host: HTMLDivElement;
let root: Root;
const flush = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const $ = (sel: string) => host.querySelector(sel) as HTMLElement | null;
const click = async (el: Element | null) => { if (!el) throw new Error('missing element'); await act(async () => { (el as HTMLElement).click(); }); await flush(); };
function typeInto(el: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  act(() => { setter.call(el, value); el.dispatchEvent(new Event('input', { bubbles: true })); });
}
async function mount(url = `/admin/marketing/brand-engine/producer?brand=${BRAND}`) {
  await act(async () => { root.render(<MemoryRouter initialEntries={[url]}><AdminBrandProducerPage /></MemoryRouter>); });
  await flush();
}
const err = (status: number, data: Record<string, unknown>) => Object.assign(new Error('x'), { response: { status, data } });

beforeEach(() => {
  jest.resetAllMocks();
  p.listProducerBrands.mockResolvedValue([{ brand_id: BRAND, name: 'Split the Work' }]);
  p.getYoutubeChannel.mockResolvedValue(null);
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => { act(() => root.unmount()); host.remove(); });

describe('BE6.2 producer page', () => {
  it('shows each brief to film with its hook, script, length and the avatar disclosure; no approve or publish control', async () => {
    p.listProducerBriefs.mockResolvedValue({ week_start: '2026-12-14', briefs: [
      B('a'),
      B('b', { host: 'avatar', script_kind: 'script', script: 'This Week in AI.', disclosure_line: 'Presented by my AI avatar.', series_name: 'This Week in AI' }),
    ] });
    await mount();
    expect(p.listProducerBriefs).toHaveBeenCalledWith(BRAND, undefined);
    expect($('h1')?.textContent).toBe('Video briefs: Split the Work');
    const a = $('[data-testid="brief-a"]')!;
    expect(a.textContent).toContain('Invoices pile up before month end');
    expect(a.textContent).toContain('Ali on camera · 9:16 · 30 to 60 s');
    expect(a.querySelector('[data-testid="brief-status"]')?.textContent).toBe('Ready to film');
    expect($('[data-testid="brief-b"]')?.textContent).toContain('Disclosure (keep on screen): Presented by my AI avatar.');
    const buttons = [...host.querySelectorAll('button')].map((x) => x.textContent ?? '');
    expect(buttons.some((t) => /approve|publish|post now|schedule/i.test(t))).toBe(false);
  });

  it('attaching a link calls the master route and shows the brief as delivered', async () => {
    p.listProducerBriefs.mockResolvedValue({ week_start: '2026-12-14', briefs: [B('a')] });
    p.deliverMaster.mockResolvedValue({ brief: B('a', { status: 'delivered', master_asset_id: 'asset-1' }), already: false });
    await mount();
    typeInto($('[data-testid="master-url"]') as HTMLInputElement, 'https://example.test/share/master-1');
    await click($('[data-testid="master-link"]'));
    expect(p.deliverMaster).toHaveBeenCalledWith(BRAND, 'a', { url: 'https://example.test/share/master-1' });
    expect($('[data-testid="brief-status"]')?.textContent).toBe('Master delivered');
    expect($('[data-testid="producer-note"]')?.textContent).toContain('Master attached to Build clips');
  });

  it('the note says what happened on LinkedIn and whether the YouTube package is ready (BE6.3)', async () => {
    p.listProducerBriefs.mockResolvedValue({ week_start: '2026-12-14', briefs: [B('a')] });
    p.deliverMaster.mockResolvedValue({
      brief: B('a', { status: 'delivered', master_asset_id: 'asset-1' }), already: false,
      cross_post: { linkedin: 'link_master', note: 'A link cannot be posted natively on LinkedIn. Upload the MP4 to post the same video there.', title: 'T', package_ok: true, problems: [] },
    });
    await mount();
    typeInto($('[data-testid="master-url"]') as HTMLInputElement, 'https://example.test/share/master-1');
    await click($('[data-testid="master-link"]'));
    const note = $('[data-testid="producer-note"]')?.textContent ?? '';
    expect(note).toContain('Upload the MP4');
    expect(note).toContain('The YouTube package is ready.');
  });

  it('crossPostSentence: attached, a package problem, an error, and nothing', () => {
    const s = jest.requireActual('../../../../../services/brandProducerApi').crossPostSentence as typeof producerModule.crossPostSentence;
    expect(s({ linkedin: 'attached', note: null, title: 'T', package_ok: true, problems: [] })).toBe('It is on the LinkedIn post too. The YouTube package is ready.');
    expect(s({ linkedin: 'no_post', note: 'No post yet.', title: 'T', package_ok: false, problems: ['Title too long.'] })).toBe('No post yet. The YouTube package needs a fix: Title too long.');
    expect(s({ linkedin: 'error', note: 'Deliver again.', title: null, package_ok: false, problems: [] })).toBe('Deliver again.');
    expect(s(null)).toBeNull();
  });

  it('an upload the account may not make says to paste a link instead; the server sentence wins when there is one', async () => {
    p.listProducerBriefs.mockResolvedValue({ week_start: '2026-12-14', briefs: [B('a')] });
    p.uploadMaster.mockRejectedValueOnce(err(403, {}));
    await mount();
    const input = $('[data-testid="master-file"]') as HTMLInputElement;
    const file = new File(['x'], 'master.mp4', { type: 'video/mp4' });
    Object.defineProperty(input, 'files', { value: [file], configurable: true });
    await act(async () => { input.dispatchEvent(new Event('change', { bubbles: true })); });
    await flush();
    expect(p.uploadMaster).toHaveBeenCalledWith(BRAND, expect.objectContaining({ id: 'a' }), file);
    expect($('[data-testid="brief-error"]')?.textContent).toContain('paste a share link instead');
    p.deliverMaster.mockRejectedValueOnce(err(400, { error: 'That link is not a valid https URL.' }));
    typeInto($('[data-testid="master-url"]') as HTMLInputElement, 'ftp://nope');
    await click($('[data-testid="master-link"]'));
    expect($('[data-testid="brief-error"]')?.textContent).toBe('That link is not a valid https URL.');
  });

  it('a 403 says the person is not a producer on this brand; an empty week says briefs appear once scripts are approved', async () => {
    p.listProducerBriefs.mockRejectedValueOnce(err(403, { error_class: 'NotProducer' }));
    await mount();
    expect($('[data-testid="producer-denied"]')).not.toBeNull();
    act(() => root.unmount());
    root = createRoot(host);
    p.listProducerBriefs.mockResolvedValue({ week_start: '2026-12-14', briefs: [] });
    await mount();
    expect($('[data-testid="producer-empty"]')?.textContent).toContain('once Ali approves their scripts');
  });

  it('a delivered brief shows the YouTube checklist; recording the link marks it On YouTube (BE6.4)', async () => {
    const checklist = [{ step: 'Title', value: 'Invoices pile up' }, { step: 'Mark it not made for kids', value: null }];
    p.listProducerBriefs.mockResolvedValue({ week_start: '2026-12-14', briefs: [B('a', { status: 'delivered', master_asset_id: 'm', checklist })] });
    p.recordYoutubeUrl.mockResolvedValue({ brief_id: 'a', youtube_url: 'https://www.youtube.com/watch?v=abcdefghijk', youtube_video_id: 'abcdefghijk', already: false });
    await mount();
    expect($('[data-testid="youtube-checklist"]')?.textContent).toContain('Invoices pile up');
    typeInto($('[data-testid="youtube-url"]') as HTMLInputElement, ' https://youtu.be/abcdefghijk ');
    await click($('[data-testid="youtube-record"]'));
    expect(p.recordYoutubeUrl).toHaveBeenCalledWith(BRAND, 'a', 'https://youtu.be/abcdefghijk');
    expect($('[data-testid="brief-status"]')?.textContent).toBe('On YouTube');
    expect($('[data-testid="youtube-published"]')?.textContent).toContain('watch?v=abcdefghijk');
    expect($('[data-testid="master-url"]')).toBeNull();
    expect($('[data-testid="youtube-handoff"]')).toBeNull();
  });

  it('a wrong-channel link shows the server sentence and leaves the brief delivered (BE6.4)', async () => {
    p.listProducerBriefs.mockResolvedValue({ week_start: '2026-12-14', briefs: [B('a', { status: 'delivered', checklist: [{ step: 'Title', value: 'T' }] })] });
    p.recordYoutubeUrl.mockRejectedValueOnce(err(422, { error: 'That video is on another channel.', error_class: 'WrongChannel' }));
    await mount();
    typeInto($('[data-testid="youtube-url"]') as HTMLInputElement, 'https://www.youtube.com/watch?v=zzzzzzzzzzz');
    await click($('[data-testid="youtube-record"]'));
    expect($('[data-testid="youtube-error"]')?.textContent).toBe('That video is on another channel.');
    expect($('[data-testid="brief-status"]')?.textContent).toBe('Master delivered');
  });

  it('a ready brief has no YouTube step; the channel setting shows the saved channel and a refusal (BE6.4)', async () => {
    p.listProducerBriefs.mockResolvedValue({ week_start: '2026-12-14', briefs: [B('a')] });
    p.getYoutubeChannel.mockResolvedValue({ handle: '@splitthework', channel_url: 'https://www.youtube.com/@splitthework' });
    p.setYoutubeChannel.mockRejectedValueOnce(err(403, { error: 'Only the approver sets the brand\'s YouTube channel', error_class: 'NotApprover' }));
    await mount();
    expect($('[data-testid="youtube-handoff"]')).toBeNull();
    expect(p.getYoutubeChannel).toHaveBeenCalledWith(BRAND);
    expect($('[data-testid="youtube-channel"]')?.textContent).toContain('https://www.youtube.com/@splitthework');
    typeInto($('[data-testid="youtube-channel-url"]') as HTMLInputElement, 'https://www.youtube.com/@other');
    await click($('[data-testid="youtube-channel-save"]'));
    expect(p.setYoutubeChannel).toHaveBeenCalledWith(BRAND, 'https://www.youtube.com/@other');
    expect($('[data-testid="youtube-channel-error"]')?.textContent).toBe('Only the approver sets the brand\'s YouTube channel');
  });

  it('with no brand chosen, lists only the brands the person produces for, or says they have none', async () => {
    await mount('/admin/marketing/brand-engine/producer');
    expect([...host.querySelectorAll('button')].map((x) => x.textContent)).toEqual(['Split the Work']);
    act(() => root.unmount());
    root = createRoot(host);
    p.listProducerBrands.mockResolvedValue([]);
    await mount('/admin/marketing/brand-engine/producer');
    expect($('[data-testid="producer-no-brands"]')).not.toBeNull();
  });
});
