/**
 * EP2.5 Feedback and issues (client): reports with #number, status in words and our visible notes; reporting sends
 * title, detail, severity and a key, confirms the #number and gets a fresh key; a failed report keeps the text and the
 * SAME key; a viewer cannot report; nothing yet shows a calm empty state.
 */
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';

const mockGet = jest.fn();
const mockReport = jest.fn();
jest.mock('../../../../services/clientIssueApi', () => ({ getIssues: (...a: unknown[]) => mockGet(...a), reportIssue: (...a: unknown[]) => mockReport(...a) }));

// eslint-disable-next-line import/first
import IssuesScreen from '../IssuesScreen';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ISSUES = [
  { id: 'i2', number: 15, title: 'Drop-off detail missing on quote', detail: null, severity: 'medium', status: 'in_progress', reportedBy: 'Jordan Lee', reportedAt: '2026-11-28T00:00:00Z', updatedAt: '2026-11-30T09:00:00Z', notes: [{ id: 'n1', body: 'Fix is in testing', at: '2026-11-30T09:00:00Z' }] },
  { id: 'i1', number: 14, title: 'Round-trip jobs priced one way', detail: null, severity: 'high', status: 'fixed', reportedBy: 'Jordan Lee', reportedAt: '2026-11-25T00:00:00Z', updatedAt: '2026-11-26T00:00:00Z', notes: [] },
];

let container: HTMLDivElement;
let root: Root | undefined;
async function settle(): Promise<void> { for (let i = 0; i < 6; i += 1) await act(async () => { await Promise.resolve(); }); }
async function render(): Promise<void> {
  container = document.createElement('div');
  document.body.appendChild(container);
  await act(async () => { root = createRoot(container); root.render(<IssuesScreen />); });
  await settle();
}
const q = (sel: string) => container.querySelector(sel) as HTMLElement | null;
const all = (sel: string) => Array.from(container.querySelectorAll(sel)) as HTMLElement[];
const button = (text: string) => Array.from(container.querySelectorAll('button')).find((b) => b.textContent === text) as HTMLButtonElement;
function type(el: HTMLInputElement, value: string): void {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, value);
  el.dispatchEvent(new Event('input', { bubbles: true }));
}

beforeEach(() => { mockGet.mockResolvedValue({ issues: ISSUES, canReport: true }); mockReport.mockResolvedValue({ number: 16 }); });
afterEach(() => { act(() => root?.unmount()); container?.remove(); jest.clearAllMocks(); });

describe('EP2.5 IssuesScreen', () => {
  it('shows each report with #number, status in words, who, and our visible notes', async () => {
    await render();
    const rows = all('[data-testid="issue"]');
    expect(rows[0].textContent).toContain('#15');
    expect(rows[0].textContent).toContain('In progress');
    expect(rows[0].textContent).toContain('Colaberry: Fix is in testing');
    expect(rows[1].textContent).toContain('Fixed');
  });

  it('reporting sends title, detail, severity and a key; confirms the #number; the next report gets a new key', async () => {
    await render();
    await act(async () => { type(q('[aria-label="What you saw"]') as HTMLInputElement, 'Totals off by a cent'); });
    const sel = q('[aria-label="How much it matters"]') as HTMLSelectElement;
    await act(async () => { sel.value = 'high'; sel.dispatchEvent(new Event('change', { bubbles: true })); });
    await act(async () => { button('Report an issue').click(); });
    await settle();
    expect(mockReport.mock.calls[0].slice(0, 3)).toEqual(['Totals off by a cent', null, 'high']);
    expect(q('[data-testid="report-form"] [role="status"]')!.textContent).toContain('#16');
    expect(mockGet).toHaveBeenCalledTimes(2);
    await act(async () => { type(q('[aria-label="What you saw"]') as HTMLInputElement, 'Another'); });
    await act(async () => { button('Report an issue').click(); });
    await settle();
    expect(mockReport.mock.calls[1][3]).not.toBe(mockReport.mock.calls[0][3]);
  });

  it('a failed report keeps the text and resends with the SAME key', async () => {
    mockReport.mockRejectedValueOnce({ response: { data: { error: 'Network' } } });
    await render();
    await act(async () => { type(q('[aria-label="What you saw"]') as HTMLInputElement, 'Totals off'); });
    await act(async () => { button('Report an issue').click(); });
    await settle();
    expect((q('[aria-label="What you saw"]') as HTMLInputElement).value).toBe('Totals off');
    await act(async () => { button('Report an issue').click(); });
    await settle();
    expect(mockReport.mock.calls[1][3]).toBe(mockReport.mock.calls[0][3]);
  });

  it('a failed reload after a report keeps the list and the #number confirmation on screen', async () => {
    mockGet.mockResolvedValueOnce({ issues: ISSUES, canReport: true }).mockRejectedValueOnce(new Error('network'));
    await render();
    await act(async () => { type(q('[aria-label="What you saw"]') as HTMLInputElement, 'Totals off'); });
    await act(async () => { button('Report an issue').click(); });
    await settle();
    expect(q('[data-testid="issues-error"]')).toBeNull();
    expect(q('[data-testid="report-form"] [role="status"]')!.textContent).toContain('#16');
    expect(all('[data-testid="issue"]')).toHaveLength(2);
  });

  it('a failed first load shows the error', async () => {
    mockGet.mockRejectedValueOnce(new Error('500'));
    await render();
    expect(q('[data-testid="issues-error"]')).not.toBeNull();
  });

  it('a viewer cannot report; nothing yet is a calm empty state', async () => {
    mockGet.mockResolvedValueOnce({ issues: [], canReport: false });
    await render();
    expect(q('[data-testid="report-form"]')).toBeNull();
    expect(q('[data-testid="issues-empty"]')).not.toBeNull();
  });
});
