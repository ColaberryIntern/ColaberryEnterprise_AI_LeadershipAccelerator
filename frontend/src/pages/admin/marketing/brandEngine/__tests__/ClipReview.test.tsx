import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import ClipReview from '../ClipReview';
import * as clipsModule from '../../../../../services/brandClipsApi';

/** BE5.3: clip review. Suggest once, see each window with its excerpt, adjust within bounds, accept to a clip spec, dismiss. */

jest.mock('../../../../../services/brandClipsApi', () => {
  const actual = jest.requireActual('../../../../../services/brandClipsApi');
  return { ...actual, listClips: jest.fn(), suggestClips: jest.fn(), adjustClip: jest.fn(), acceptClip: jest.fn(), dismissClip: jest.fn() };
});
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const api = clipsModule as jest.Mocked<typeof clipsModule>;
const BRAND = '280162e1-3e36-434a-a23c-342545777e1b';
const VIDEO = 'aaaaaaaa-0000-4000-8000-000000000002';
const clip = (id: string, over: Partial<clipsModule.Clip> = {}): clipsModule.Clip => ({
  id, source_id: VIDEO, start_ms: 60_000, end_ms: 110_000, hook: `Hook ${id}`, problem: 'Leaders lose a day to triage',
  confidence: 'lower', status: 'suggested', derived_asset_id: null, produce_status: null, produce_error: null, media: 'needs_media',
  spec: null, excerpt: 'Your inbox is a job, not a task.', ...over,
});
const SPEC: clipsModule.ClipSpec = {
  version: 1, source_start: '01:00', source_end: '01:50', start_ms: 60_000, end_ms: 110_000, duration_s: 50, hook: 'Hook c1',
  problem: 'p', captions: [{ start_ms: 0, end_ms: 4000, text: 'Your inbox is a job' }], script: 'Your inbox is a job',
};

let host: HTMLDivElement;
let root: Root;
const flush = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const all = (sel: string) => Array.from(host.querySelectorAll(sel)) as HTMLElement[];
const button = (label: string) => Array.from(host.querySelectorAll('button')).find((b) => b.textContent === label) as HTMLButtonElement | undefined;
const click = async (el: Element | undefined) => { if (!el) throw new Error('missing'); await act(async () => { (el as HTMLElement).click(); }); await flush(); };
function typeInto(el: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  act(() => { setter.call(el, value); el.dispatchEvent(new Event('input', { bubbles: true })); });
}
async function mount(url: string | null = null) {
  await act(async () => { root.render(<ClipReview brandId={BRAND} videoId={VIDEO} url={url} durationS={600} />); });
  await flush();
}

beforeEach(() => {
  jest.resetAllMocks();
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => { act(() => root.unmount()); host.remove(); });

it('no clips yet: Suggest clips asks once and shows each window with its hook, problem, excerpt and lower confidence', async () => {
  api.listClips.mockResolvedValueOnce([]).mockResolvedValue([clip('c1'), clip('c2', { start_ms: 300_000, end_ms: 345_000 })]);
  api.suggestClips.mockResolvedValue({ clips: [], already: false });
  await mount();
  await click(button('Suggest clips'));
  expect(api.suggestClips).toHaveBeenCalledWith(BRAND, VIDEO);
  const cards = all('[data-testid="clip-card"]');
  expect(cards).toHaveLength(2);
  expect(cards[0].textContent).toContain('1:00 to 1:50 · 50s');
  expect(cards[0].textContent).toContain('Hook c1');
  expect(cards[0].textContent).toContain('Problem: Leaders lose a day to triage');
  expect(cards[0].textContent).toContain('Your inbox is a job, not a task.');
  expect(cards[0].textContent).toContain('Lower confidence');
  expect(button('Suggest clips')).toBeUndefined();
});

it('a linked video gets a preview link at the clip window; an upload has none', async () => {
  api.listClips.mockResolvedValue([clip('c1')]);
  await mount('https://youtu.be/x');
  expect((host.querySelector('a') as HTMLAnchorElement).href).toBe('https://youtu.be/x#t=60,110');
  act(() => root.unmount());
  root = createRoot(host);
  await mount(null);
  expect(host.querySelector('a')).toBeNull();
});

it('accept shows the clip spec and that it still needs media (cutter off)', async () => {
  api.listClips.mockResolvedValueOnce([clip('c1')]).mockResolvedValue([clip('c1', { status: 'accepted', produce_status: 'spec_only', spec: SPEC, derived_asset_id: 'd1' })]);
  api.acceptClip.mockResolvedValue(clip('c1'));
  await mount();
  await click(button('Accept'));
  expect(api.acceptClip).toHaveBeenCalledWith(BRAND, 'c1');
  const spec = host.querySelector('[data-testid="clip-spec"]') as HTMLElement;
  expect(spec.textContent).toContain('Needs media: cut it from the clip spec');
  expect(spec.textContent).toContain('Clip spec (01:00 to 01:50, 1 captions)');
  expect(button('Accept')).toBeUndefined();
});

it('dismiss removes the clip from the list', async () => {
  api.listClips.mockResolvedValueOnce([clip('c1')]).mockResolvedValue([clip('c1', { status: 'dismissed' })]);
  api.dismissClip.mockResolvedValue(clip('c1'));
  await mount();
  await click(button('Dismiss'));
  expect(api.dismissClip).toHaveBeenCalledWith(BRAND, 'c1');
  expect(all('[data-testid="clip-card"]')).toHaveLength(0);
  expect(host.textContent).toContain('All suggestions were dismissed.');
});

it('adjust: a window outside 30 to 90 seconds is refused before sending; a good one is sent in seconds', async () => {
  api.listClips.mockResolvedValue([clip('c1')]);
  api.adjustClip.mockResolvedValue(clip('c1'));
  await mount();
  await click(button('Adjust'));
  const [start, end] = all('input[type="number"]') as HTMLInputElement[];
  typeInto(start, '60');
  typeInto(end, '70');
  await click(button('Save'));
  expect(api.adjustClip).not.toHaveBeenCalled();
  expect(host.querySelector('[role="alert"]')?.textContent).toBe('A clip is 30 to 90 seconds long.');
  typeInto(end, '100');
  await click(button('Save'));
  expect(api.adjustClip).toHaveBeenCalledWith(BRAND, 'c1', 60, 100);
});

it('a server refusal shows its sentence and nothing else changes', async () => {
  api.listClips.mockResolvedValue([]);
  api.suggestClips.mockRejectedValue({ response: { data: { error: 'Clips need a finished transcript first. Transcribe the video, then suggest clips.' } } });
  await mount();
  await click(button('Suggest clips'));
  expect(host.querySelector('[role="alert"]')?.textContent).toContain('Clips need a finished transcript first');
});

describe('brandClipsApi helpers', () => {
  it('clock, adjustProblem, mediaLine', () => {
    expect(clipsModule.clock(65_000)).toBe('1:05');
    expect(clipsModule.clock(3_725_000)).toBe('1:02:05');
    expect(clipsModule.adjustProblem(0, 45, 600)).toBeNull();
    expect(clipsModule.adjustProblem(580, 620, 600)).toBe('The clip must stay inside the video.');
    expect(clipsModule.adjustProblem(Number.NaN, 45, 600)).toBe('Enter the start and end in seconds.');
    expect(clipsModule.mediaLine(clip('c', { produce_status: 'cut', media: 'ready' })).tone).toBe('ok');
    expect(clipsModule.mediaLine(clip('c', { produce_status: 'failed' })).text).toContain('by hand');
  });
});
