import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import IdeasPanel, { transcriptionNote } from '../IdeasPanel';
import * as ideasModule from '../../../../../services/brandIdeasApi';

/** BE3.1: the Ideas tab. Save a typed idea, see it listed, dismiss it, retry a failed voice note. */

jest.mock('../../../../../services/brandIdeasApi', () => ({
  listIdeas: jest.fn(), captureText: jest.fn(), captureVoice: jest.fn(), dismiss: jest.fn(), retry: jest.fn(), markShipped: jest.fn(),
  newCaptureId: jest.fn(() => '11111111-2222-4333-8444-555555555555'),
}));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const api = ideasModule as jest.Mocked<typeof ideasModule>;
const BRAND = '280162e1-3e36-434a-a23c-342545777e1b';
const idea = (id: string, over: Partial<ideasModule.Idea> = {}): ideasModule.Idea => ({
  id, title: `Idea ${id}`, body: `Idea ${id}`, source: 'typed', source_ref: null, pillar: null, state: 'new',
  created_at: '2026-12-11T18:00:00.000Z', transcription: null, note: false, ...over,
});

let host: HTMLDivElement;
let root: Root;
const flush = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const all = (sel: string) => Array.from(host.querySelectorAll(sel)) as HTMLElement[];
const button = (label: string, scope: ParentNode = host) => Array.from(scope.querySelectorAll('button')).find((b) => b.textContent === label) as HTMLButtonElement | undefined;
const click = async (el: Element | undefined) => { if (!el) throw new Error('missing'); await act(async () => { (el as HTMLElement).click(); }); await flush(); };
function typeInto(el: HTMLTextAreaElement | HTMLInputElement, value: string) {
  const proto = el instanceof HTMLInputElement ? HTMLInputElement.prototype : HTMLTextAreaElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, 'value')!.set!;
  act(() => { setter.call(el, value); el.dispatchEvent(new Event('input', { bubbles: true })); });
}
async function mount() { await act(async () => { root.render(<IdeasPanel brandId={BRAND} />); }); await flush(); }

beforeEach(() => {
  jest.clearAllMocks();
  api.newCaptureId.mockReturnValue('11111111-2222-4333-8444-555555555555'); // CRA resets mock implementations before each test
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => { act(() => root.unmount()); host.remove(); });

it('saves a typed idea with a capture id, clears the box, and lists it first', async () => {
  api.listIdeas.mockResolvedValue([idea('old', { created_at: '2026-12-10T18:00:00.000Z' })]);
  api.captureText.mockResolvedValue({ idea: idea('new', { title: 'Draw the third box' }), already: false });
  await mount();
  const box = host.querySelector('textarea') as HTMLTextAreaElement;
  typeInto(box, '  Draw the third box  ');
  await click(button('Save idea'));
  expect(api.captureText).toHaveBeenCalledWith(BRAND, 'Draw the third box', '11111111-2222-4333-8444-555555555555');
  expect(box.value).toBe('');
  expect(all('[data-testid="idea-card"]').map((c) => c.querySelector('.fw-semibold')?.textContent)).toEqual(['Draw the third box', 'Idea old']);
});

it('keeps the text and shows the error when saving fails', async () => {
  api.listIdeas.mockResolvedValue([]);
  api.captureText.mockRejectedValue(Object.assign(new Error('x'), { response: { status: 500, data: { error: 'Could not save that.' } } }));
  await mount();
  const box = host.querySelector('textarea') as HTMLTextAreaElement;
  typeInto(box, 'keep me');
  await click(button('Save idea'));
  expect(box.value).toBe('keep me');
  expect(host.querySelector('[role="alert"]')?.textContent).toContain('Could not save that.');
});

it('Save is disabled for blank text', async () => {
  api.listIdeas.mockResolvedValue([]);
  await mount();
  expect(button('Save idea')?.disabled).toBe(true);
});

it('dismiss removes the idea from the list', async () => {
  api.listIdeas.mockResolvedValue([idea('a'), idea('b')]);
  api.dismiss.mockResolvedValue({ idea: idea('a', { state: 'dismissed' }), already: false });
  await mount();
  await click(button('Dismiss', all('[data-testid="idea-card"]')[0]));
  expect(api.dismiss).toHaveBeenCalledWith(BRAND, 'a');
  expect(all('[data-testid="idea-card"]')).toHaveLength(1);
});

it('a failed voice note says so and Retry shows the transcript', async () => {
  const failed = idea('v', { source: 'voice', title: 'Voice note (transcription failed: retry)', body: '', transcription: { status: 'failed', error_class: 'RateLimitError', attempts: 1, updated_at: '' } });
  api.listIdeas.mockResolvedValue([failed]);
  api.retry.mockResolvedValue({ idea: idea('v', { source: 'voice', title: 'Split intake first', body: 'Split intake first', transcription: { status: 'done', error_class: null, attempts: 2, updated_at: '' } }) });
  await mount();
  expect(host.textContent).toContain('Transcription failed (RateLimitError). Your recording is kept.');
  await click(button('Retry'));
  expect(host.textContent).toContain('Split intake first');
  expect(button('Retry')).toBeUndefined();
});

it('a load failure offers Try again', async () => {
  api.listIdeas.mockRejectedValueOnce(new Error('down')).mockResolvedValueOnce([idea('a')]);
  await mount();
  await click(button('Try again'));
  expect(all('[data-testid="idea-card"]')).toHaveLength(1);
});

it('transcriptionNote words every state', () => {
  const t = (status: ideasModule.Transcription['status'], error_class: string | null = null) => idea('x', { transcription: { status, error_class, attempts: 1, updated_at: '' } });
  expect(transcriptionNote(idea('x'))).toBeNull();
  expect(transcriptionNote(t('done'))).toBeNull();
  expect(transcriptionNote(t('pending'))?.retry).toBe(false);
  expect(transcriptionNote(t('paused_cap'))).toMatchObject({ retry: true });
  expect(transcriptionNote(t('failed', 'AudioMissing'))).toMatchObject({ retry: false });
  expect(transcriptionNote(t('failed', 'EmptyTranscript'))?.text).toContain('No speech');
});

it('marks shipped work with a link and one line, then closes the form (BE3.2)', async () => {
  api.listIdeas.mockResolvedValue([]);
  api.markShipped.mockResolvedValue({ idea: idea('s', { source: 'shipped_work', title: 'Cut intake to 4 steps' }), already: false });
  await mount();
  await click(Array.from(host.querySelectorAll('button')).find((b) => b.textContent === 'Mark shipped work as shareable'));
  const save = button('Save as idea');
  expect(save?.disabled).toBe(true);
  typeInto(host.querySelector('#be-ship-ref') as HTMLInputElement, ' https://github.com/o/r/pull/1 ');
  typeInto(host.querySelector('#be-ship-line') as HTMLInputElement, 'Cut intake to 4 steps');
  await click(button('Save as idea'));
  expect(api.markShipped).toHaveBeenCalledWith(BRAND, 'https://github.com/o/r/pull/1', 'Cut intake to 4 steps');
  expect(host.querySelector('[data-testid="ship-form"]')).toBeNull();
  expect(host.textContent).toContain('Shipped work');
});

it('a Monday-session note is labeled Note', async () => {
  api.listIdeas.mockResolvedValue([idea('n', { source: 'monday_session', note: true, title: 'Monday session 2026-12-14: recap missing' })]);
  await mount();
  expect(host.textContent).toContain('Monday session');
  expect(host.querySelector('.badge')?.textContent).toBe('Note');
});
