const mockFetchPack = jest.fn();
const mockStart = jest.fn();
const mockCode = jest.fn();
const mockCall = jest.fn();
jest.mock('../../../services/solutionPackApi', () => ({
  fetchPack: (...a: unknown[]) => mockFetchPack(...a),
  startDemo: (...a: unknown[]) => mockStart(...a),
  requestCallCode: (...a: unknown[]) => mockCode(...a),
  requestCall: (...a: unknown[]) => mockCall(...a),
  sendMessage: jest.fn(),
  fetchSummary: jest.fn(),
  shareLead: jest.fn(),
  MAX_MESSAGE_CHARS: 500,
  errorText: (e: { response?: { data?: { error?: string } } }, f = 'x') => e?.response?.data?.error ?? f,
  errorClassOf: (e: { response?: { data?: { error_class?: string } } }) => e?.response?.data?.error_class ?? '',
  statusOf: (e: { response?: { status?: number } }) => e?.response?.status ?? 0,
}));

import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import SolutionPackPage from '../SolutionPackPage';
import CallMePanel, { CONSENT_TEXT } from '../CallMePanel';

/** SP1.10: the "Call me now" panel. Hidden unless the feature is on AND the demo started; the two steps; errors. */
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const pack = (callAvailable: boolean) => ({
  slug: 'insurance', status: 'live' as const, industry: 'insurance agency',
  names: { card_label: 'Example label', card_tag: 'TRY IT LIVE', promise: 'Example promise' },
  job: { summary: 'Example', steps: ['a'] },
  try_it_form: [{ key: 'agency' as const, label: 'Agency name', required: true, notes: '' }, { key: 'persona' as const, label: 'Agent persona', required: true, notes: '' }],
  personas: [{ key: 'alex', name: 'Alex', tone: 'warm', voice: 'female', languages: ['en'] }],
  lines: [],
  flyer: { kicker: 'k', headline: 'Example headline', steps: ['One', 'Two', 'Three'], what_you_get: ['A'], price_line: '', fine_print: '' },
  sample_phone: null, call_available: callAvailable,
});

let container: HTMLDivElement;
let root: Root | null = null;
beforeEach(() => { container = document.createElement('div'); document.body.appendChild(container); [mockFetchPack, mockStart, mockCode, mockCall].forEach((m) => m.mockReset()); });
afterEach(() => { act(() => root?.unmount()); root = null; container.remove(); });

async function mount(el: React.ReactElement) { await act(async () => { root = createRoot(container); root.render(el); }); }
function type(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')!.set!;
  act(() => { setter.call(input, value); input.dispatchEvent(new Event('input', { bubbles: true })); });
}
const q = <T extends Element>(sel: string) => container.querySelector(sel) as T;
const submit = async () => { await act(async () => { (q<HTMLButtonElement>('.sp-call-form button[type="submit"]')).click(); }); };

async function startedPage(callAvailable: boolean) {
  mockFetchPack.mockResolvedValue({ session_id: 's1', preview: false, turns_max: 12, pack: pack(callAvailable) });
  mockStart.mockResolvedValue({ turns_max: 12, site_status: 'none', office_hours: null, office_hours_source: null });
  await mount(<MemoryRouter initialEntries={['/solutions/insurance']}><Routes><Route path="/solutions/:slug" element={<SolutionPackPage />} /></Routes></MemoryRouter>);
  expect(q('.sp-call')).toBeNull(); // never before the demo starts
  type(q<HTMLInputElement>('#sp-agency'), 'Sample Agency');
  await act(async () => { (q<HTMLButtonElement>('.sp-go')).click(); });
}

describe('CallMePanel on the page', () => {
  it('hidden when the feature is off, even after the demo starts', async () => {
    await startedPage(false);
    expect(mockStart).toHaveBeenCalled();
    expect(q('.sp-call')).toBeNull();
  });
  it('shown after the demo starts when the feature is on', async () => {
    await startedPage(true);
    expect(q('.sp-call')).not.toBeNull();
    expect(container.textContent).toContain('answers as Sample Agency');
  });
});

describe('CallMePanel steps', () => {
  it('number + consent -> code sent -> 6-digit code -> calling', async () => {
    mockCode.mockResolvedValue({ status: 'code_sent', expires_in_minutes: 10 });
    mockCall.mockResolvedValue({ status: 'calling', outcome: 'accepted' });
    await mount(<CallMePanel slug="insurance" sessionId="s1" agency="Sample Agency" />);
    expect(container.textContent).toContain(CONSENT_TEXT);
    expect(q<HTMLLabelElement>('label[for="sp-call-phone"]')).not.toBeNull();
    type(q<HTMLInputElement>('#sp-call-phone'), '214 555 0123');
    await submit();
    expect(mockCode).not.toHaveBeenCalled();
    expect(q('[role="alert"]')?.textContent).toMatch(/Tick the box/);
    await act(async () => { q<HTMLInputElement>('.sp-call input[type="checkbox"]').click(); });
    await submit();
    expect(mockCode).toHaveBeenCalledWith('insurance', 's1', '214 555 0123');
    expect(q('#sp-call-code')).not.toBeNull();
    type(q<HTMLInputElement>('#sp-call-code'), '12a3456');
    expect(q<HTMLInputElement>('#sp-call-code').value).toBe('123456');
    await submit();
    expect(mockCall).toHaveBeenCalledWith('insurance', 's1', '123456');
    expect(q('[role="status"]')?.textContent).toMatch(/^Calling you now\./);
  });

  it('shows the server sentence for a refusal; a wrong code stays on the code step, too many goes back to the number', async () => {
    mockCode.mockResolvedValueOnce({ status: 'code_sent', expires_in_minutes: 10 });
    await mount(<CallMePanel slug="insurance" sessionId="s1" agency="" />);
    type(q<HTMLInputElement>('#sp-call-phone'), '214 555 0123');
    await act(async () => { q<HTMLInputElement>('.sp-call input[type="checkbox"]').click(); });
    await submit();
    mockCall.mockRejectedValueOnce({ response: { status: 400, data: { error: 'That code did not match. Check the text and try again.', error_class: 'WrongCode' } } });
    type(q<HTMLInputElement>('#sp-call-code'), '000000');
    await submit();
    expect(q('[role="alert"]')?.textContent).toBe('That code did not match. Check the text and try again.');
    expect(q('#sp-call-code')).not.toBeNull();
    mockCall.mockRejectedValueOnce({ response: { status: 429, data: { error: 'That code was wrong 5 times. Ask for a new code.', error_class: 'TooManyAttempts' } } });
    await submit();
    expect(q('[role="alert"]')?.textContent).toMatch(/Ask for a new code/);
    expect(q('#sp-call-phone')).not.toBeNull();
  });

  it('a refused code request shows why and stays on the number step', async () => {
    mockCode.mockRejectedValueOnce({ response: { status: 429, data: { error: 'That number has had enough demo calls today. Try again tomorrow.', error_class: 'NumberLimit' } } });
    await mount(<CallMePanel slug="insurance" sessionId="s1" agency="" />);
    type(q<HTMLInputElement>('#sp-call-phone'), '214 555 0123');
    await act(async () => { q<HTMLInputElement>('.sp-call input[type="checkbox"]').click(); });
    await submit();
    expect(q('[role="alert"]')?.textContent).toMatch(/enough demo calls today/);
    expect(q('#sp-call-phone')).not.toBeNull();
  });
});
