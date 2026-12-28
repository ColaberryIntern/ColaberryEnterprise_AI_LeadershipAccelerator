/** SC9.2 (R5_DESIGN_NOTE.md D5): "Finish your intake" on the client site: steps, the meter, resume, errors, sending once. */
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';

const mockGetDraft = jest.fn();
const mockSave = jest.fn();
const mockPromote = jest.fn();
jest.mock('../../../services/orgApi', () => ({
  getIntakeDraft: (...a: unknown[]) => mockGetDraft(...a),
  saveIntakeStep: (...a: unknown[]) => mockSave(...a),
  promoteIntakeDraft: (...a: unknown[]) => mockPromote(...a),
}));

// eslint-disable-next-line import/first
import ClientIntake, { SAVE_FAILED } from '../ClientIntake';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type Key = 'process' | 'figures' | 'about' | 'reach';
const ANSWERS = { fullName: 'Dana Reyes', email: 'dana@example.com', company: 'Reyes Builders', process: 'Bids are retyped by hand.', hoursPerWeek: 9, peopleCount: 40 };
const draft = (done: Key[], answers: Record<string, unknown> = ANSWERS, extra: Record<string, unknown> = {}) => ({
  id: 'd-1', answers, promoted: false,
  steps: (['process', 'figures', 'about', 'reach'] as Key[]).map((key) => ({ key, done: done.includes(key) })),
  missing: done.length === 4 ? [] : ['phone', 'consentContact'], complete: done.length === 4,
  stages: [{ key: 'card', label: 'Opened the card', done: true }, { key: 'signup', label: 'Signed up', done: true },
    { key: 'intake', label: `Intake ${done.length} of 4`, done: false }, { key: 'demo', label: 'Demo not started', done: false }],
  ...extra,
});

let container: HTMLDivElement;
let root: Root | undefined;
const onSent = jest.fn();
const flush = async () => { for (let i = 0; i < 5; i += 1) await act(async () => { await Promise.resolve(); }); };
async function render(): Promise<void> {
  container = document.createElement('div');
  document.body.appendChild(container);
  await act(async () => { root = createRoot(container); root.render(<ClientIntake fallback={<p data-testid="fallback">no project</p>} onSent={onSent} />); });
  await flush();
}
afterEach(() => {
  act(() => root?.unmount()); container?.remove();
  [mockGetDraft, mockSave, mockPromote, onSent].forEach((m) => m.mockReset());
});

const q = (sel: string) => container.querySelector(sel) as HTMLElement | null;
const meter = () => Number(q('[data-testid="ci-meter"]')!.getAttribute('aria-valuenow'));
function type(id: string, value: string): void {
  const el = q(`#${id}`) as HTMLInputElement | HTMLTextAreaElement;
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  act(() => { Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(el, value); el.dispatchEvent(new Event('input', { bubbles: true })); });
}
async function submit(): Promise<void> {
  await act(async () => { (q('form button[type="submit"]') as HTMLButtonElement).click(); });
  await flush();
}

describe('ClientIntake', () => {
  it('no draft, or a draft that cannot be read: the fallback (the "no AI project" card) shows', async () => {
    mockGetDraft.mockResolvedValue(null);
    await render();
    expect(q('[data-testid="fallback"]')).not.toBeNull();
    act(() => root?.unmount()); container.remove();
    mockGetDraft.mockRejectedValue(new Error('404'));
    await render();
    expect(q('[data-testid="fallback"]')).not.toBeNull();
    expect(q('[data-testid="client-intake"]')).toBeNull();
  });

  it('resumes at the first missing step, with the meter from the server (3 of 4)', async () => {
    mockGetDraft.mockResolvedValue(draft(['process', 'figures', 'about']));
    await render();
    expect(q('[data-testid="ci-step-reach"]')).not.toBeNull();
    expect(meter()).toBe(3);
    expect(container.textContent).toContain('3 of 4 steps done');
    expect(container.textContent).toContain('Finish your intake');
    // SC9.3: the stage line from the server.
    expect(Array.from(container.querySelectorAll('[data-testid="stage-line"] li')).map((li) => li.textContent))
      .toEqual(['Opened the card (done)', 'Signed up (done)', 'Intake 3 of 4', 'Demo not started']);
  });

  it('every saved answer is there after a reload (the form reads the stored answers)', async () => {
    mockGetDraft.mockResolvedValue(draft(['process', 'figures', 'about']));
    await render();
    await act(async () => { (Array.from(container.querySelectorAll('ol button')).find((b) => b.textContent?.includes('Your process')) as HTMLButtonElement).click(); });
    expect((q('#ci-process') as HTMLTextAreaElement).value).toBe('Bids are retyped by hand.');
    await act(async () => { (Array.from(container.querySelectorAll('ol button')).find((b) => b.textContent?.includes('The two figures')) as HTMLButtonElement).click(); });
    expect((q('#ci-hoursPerWeek') as HTMLInputElement).value).toBe('9');
    expect((q('#ci-peopleCount') as HTMLInputElement).value).toBe('40');
  });

  it('a step saves its own slice, the meter follows the answer, and it moves to the next missing step', async () => {
    mockGetDraft.mockResolvedValue(draft(['about'], { ...ANSWERS, process: '' }));
    mockSave.mockResolvedValue(draft(['process', 'figures', 'about'], { ...ANSWERS, process: 'Invoices pile up' }));
    await render();
    expect(q('[data-testid="ci-step-process"]')).not.toBeNull();
    expect(meter()).toBe(1); // steps done (About you), not the position of the open step
    type('ci-process', '  Invoices pile up ');
    await submit();
    expect(mockSave).toHaveBeenCalledTimes(1);
    expect(mockSave).toHaveBeenCalledWith('process', { service: '', department: '', startTiming: '', process: 'Invoices pile up' });
    expect(meter()).toBe(3);
    expect(q('[data-testid="ci-step-reach"]')).not.toBeNull();
  });

  it('numbers go as numbers and a blank figure as null', async () => {
    mockGetDraft.mockResolvedValue(draft(['process', 'about'], { ...ANSWERS, hoursPerWeek: null, peopleCount: null }, { steps: [{ key: 'process', done: true }, { key: 'figures', done: false }, { key: 'about', done: true }, { key: 'reach', done: false }] }));
    mockSave.mockResolvedValue(draft(['process', 'figures', 'about']));
    await render();
    type('ci-hoursPerWeek', '12.5');
    await submit();
    expect(mockSave).toHaveBeenCalledWith('figures', { peopleCount: null, hoursPerWeek: 12.5, requiredReturn: '', otherDeciders: '' });
  });

  it('a 400 names the questions to fix; another failure says "That did not save. Try again." and keeps what was typed', async () => {
    mockGetDraft.mockResolvedValue(draft(['process', 'figures', 'about']));
    mockSave.mockRejectedValueOnce({ response: { status: 400, data: { error: 'Check your answers and try again.', fields: ['phone'] } } })
      .mockRejectedValueOnce({ response: { status: 500, data: { error: SAVE_FAILED } } });
    await render();
    type('ci-phone', '12');
    await submit();
    expect(q('[role="alert"]')!.textContent).toBe('Check these and try again: Mobile number.');
    await submit();
    expect(q('[role="alert"]')!.textContent).toBe(SAVE_FAILED);
    expect((q('#ci-phone') as HTMLInputElement).value).toBe('12');
    expect(mockPromote).not.toHaveBeenCalled();
  });

  it('saving the last step sends the intake once, then says it is in', async () => {
    mockGetDraft.mockResolvedValue(draft(['process', 'figures', 'about']));
    mockSave.mockResolvedValue(draft(['process', 'figures', 'about', 'reach'], { ...ANSWERS, phone: '214-555-0100', consentContact: true }));
    mockPromote.mockResolvedValue('intake-1');
    await render();
    type('ci-phone', '214-555-0100');
    await act(async () => { (q('#ci-consentContact') as HTMLInputElement).click(); });
    await submit();
    expect(mockSave).toHaveBeenCalledWith('reach', { phone: '214-555-0100', callConsent: false, consentContact: true });
    expect(mockPromote).toHaveBeenCalledTimes(1);
    expect(q('[data-testid="client-intake-sent"]')!.textContent).toContain('Your intake is in.');
    expect(onSent).toHaveBeenCalledTimes(1);
  });

  it('SC9.3: after sending, the stage line is the server\'s fresh one ("Intake sent"), never the stale pre-send line', async () => {
    const sentDraft = draft(['process', 'figures', 'about', 'reach'], ANSWERS, { promoted: true,
      stages: [{ key: 'card', label: 'Opened the card', done: true }, { key: 'signup', label: 'Signed up', done: true },
        { key: 'intake', label: 'Intake sent', done: true }, { key: 'demo', label: 'Demo not started', done: false }] });
    mockGetDraft.mockResolvedValueOnce(draft(['process', 'figures', 'about', 'reach'])).mockResolvedValueOnce(sentDraft);
    mockPromote.mockResolvedValue('intake-1');
    await render();
    await act(async () => { (Array.from(container.querySelectorAll('button')).find((b) => b.textContent === 'Send my intake') as HTMLButtonElement).click(); });
    await flush();
    expect(q('[data-testid="client-intake-sent"] [data-testid="stage-line"]')!.textContent).toContain('Intake sent');
  });

  it('SC9.3: if the read after sending fails, the sent view shows no stage line (and still says it is in)', async () => {
    mockGetDraft.mockResolvedValueOnce(draft(['process', 'figures', 'about', 'reach'])).mockRejectedValueOnce(new Error('500'));
    mockPromote.mockResolvedValue('intake-1');
    await render();
    await act(async () => { (Array.from(container.querySelectorAll('button')).find((b) => b.textContent === 'Send my intake') as HTMLButtonElement).click(); });
    await flush();
    expect(q('[data-testid="client-intake-sent"]')!.textContent).toContain('Your intake is in.');
    expect(q('[data-testid="stage-line"]')).toBeNull();
  });

  it('at 390 px a failed send keeps every answer, says "That did not save. Try again.", and a retry sends once', async () => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 390 });
    mockGetDraft.mockResolvedValue(draft(['process', 'figures', 'about', 'reach'], { ...ANSWERS, phone: '214-555-0100', consentContact: true }));
    mockPromote.mockRejectedValueOnce({ response: { status: 502, data: { error: SAVE_FAILED } } }).mockResolvedValueOnce('intake-1');
    await render();
    const sendBtn = () => Array.from(container.querySelectorAll('button')).find((b) => b.textContent === 'Send my intake') as HTMLButtonElement;
    expect(q('[data-testid="ci-send"]')).not.toBeNull();
    expect(sendBtn().style.minHeight).toBe('44px');
    await act(async () => { sendBtn().click(); });
    await flush();
    expect(q('[role="alert"]')!.textContent).toBe(SAVE_FAILED);
    await act(async () => { (Array.from(container.querySelectorAll('ol button')).find((b) => b.textContent?.includes('How we reach you')) as HTMLButtonElement).click(); });
    expect((q('#ci-phone') as HTMLInputElement).value).toBe('214-555-0100');
    expect((q('#ci-phone') as HTMLInputElement).style.width).toBe('100%');
    await act(async () => { (Array.from(container.querySelectorAll('ol button')).find((b) => b.textContent?.includes('About you')) as HTMLButtonElement).click(); });
    expect(q('[data-testid="ci-email"]')!.textContent).toContain('dana@example.com');
    expect(mockPromote).toHaveBeenCalledTimes(1);
  });

  it('a double tap on Send sends once', async () => {
    mockGetDraft.mockResolvedValue(draft(['process', 'figures', 'about', 'reach']));
    let resolve!: (v: string) => void;
    mockPromote.mockReturnValue(new Promise<string>((r) => { resolve = r; }));
    await render();
    const btn = Array.from(container.querySelectorAll('button')).find((b) => b.textContent === 'Send my intake') as HTMLButtonElement;
    await act(async () => { btn.click(); btn.click(); });
    await act(async () => { resolve('intake-1'); });
    await flush();
    expect(mockPromote).toHaveBeenCalledTimes(1);
    expect(q('[data-testid="client-intake-sent"]')).not.toBeNull();
  });

  it('an intake already sent shows that it is in, with no form', async () => {
    mockGetDraft.mockResolvedValue(draft(['process', 'figures', 'about', 'reach'], ANSWERS, { promoted: true }));
    await render();
    expect(q('[data-testid="client-intake-sent"]')).not.toBeNull();
    expect(q('form')).toBeNull();
  });
});
