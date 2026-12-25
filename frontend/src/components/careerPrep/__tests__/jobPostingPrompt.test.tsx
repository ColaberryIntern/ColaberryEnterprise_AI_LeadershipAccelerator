import React from 'react';
import { act } from 'react-dom/test-utils';
import { createRoot, type Root } from 'react-dom/client';
import type { SessionApi } from '../useSession';
import { SessionRunner } from '../SessionRunner';

const mockPut = jest.fn();
jest.mock('../careerPrepApi', () => ({ putJobPosting: (...a: unknown[]) => mockPut(...a) }));

let root: Root | null = null;
let host: HTMLDivElement | null = null;
function mount(el: React.ReactElement): HTMLDivElement {
  const h = document.createElement('div');
  document.body.appendChild(h);
  const r = createRoot(h);
  host = h; root = r;
  act(() => { r.render(el); });
  return h;
}
afterEach(() => { if (root) { const r = root; act(() => r.unmount()); } host?.remove(); host = null; root = null; });
beforeEach(() => mockPut.mockReset());
const flush = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const idle = { session: null, state: { status: 'idle' }, start: jest.fn() } as unknown as SessionApi;
const JD = 'Build and maintain Azure SQL tables and Power BI semantic models for governed reporting.';
const type = (h: HTMLElement, v: string) => act(() => {
  const t = h.querySelector('[data-testid="cp-posting-text"]') as HTMLTextAreaElement;
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(t, v);
  t.dispatchEvent(new Event('input', { bubbles: true }));
});
const save = (h: HTMLElement) => h.querySelector('[data-testid="cp-posting-save"]') as HTMLButtonElement;

describe('the job posting prompt on the start screen (usage findings 2026-12-22)', () => {
  it('shows only for an interview with no questions of its own; Start works either way', () => {
    const h = mount(<SessionRunner s={idle} type="behavioral" hasPlan interviewId="iv-1" />);
    expect(h.querySelector('[data-testid="cp-posting-prompt"]')).not.toBeNull();
    expect(h.querySelector('[data-testid="cp-session-start"]')).not.toBeNull();
    act(() => root!.render(<SessionRunner s={idle} type="behavioral" hasPlan interviewId="iv-1" questions={['Q1?']} />));
    expect(h.querySelector('[data-testid="cp-posting-prompt"]')).toBeNull();
    act(() => root!.render(<SessionRunner s={idle} type="behavioral" hasPlan />));
    expect(h.querySelector('[data-testid="cp-posting-prompt"]')).toBeNull();
  });

  it('waits for enough text, saves the posting for that interview, and reloads the room', async () => {
    mockPut.mockResolvedValue({ questions: ['Tell me about an Azure SQL table you built.'] });
    const onSaved = jest.fn();
    const h = mount(<SessionRunner s={idle} type="behavioral" hasPlan interviewId="iv-1" onPostingSaved={onSaved} />);
    type(h, 'too short');
    expect(save(h).disabled).toBe(true);
    type(h, `  ${JD}  `);
    expect(save(h).disabled).toBe(false);
    await act(async () => { save(h).click(); });
    await flush();
    expect(mockPut).toHaveBeenCalledWith('iv-1', JD);
    expect(onSaved).toHaveBeenCalledTimes(1);
  });

  it('says plainly when the save failed or no questions came back, and keeps the text', async () => {
    const onSaved = jest.fn();
    const h = mount(<SessionRunner s={idle} type="behavioral" hasPlan interviewId="iv-1" onPostingSaved={onSaved} />);
    type(h, JD);
    mockPut.mockRejectedValueOnce(new Error('offline'));
    await act(async () => { save(h).click(); });
    await flush();
    expect(h.querySelector('[data-testid="cp-posting-note"]')?.textContent).toContain('Could not save the job posting');
    expect((h.querySelector('[data-testid="cp-posting-text"]') as HTMLTextAreaElement).value).toBe(JD);
    mockPut.mockResolvedValueOnce({ questions: null });
    await act(async () => { save(h).click(); });
    await flush();
    expect(h.querySelector('[data-testid="cp-posting-note"]')?.textContent).toContain('Paste it again to retry');
    expect(onSaved).not.toHaveBeenCalled();
  });
});
