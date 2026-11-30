/**
 * EP2.4 Decisions (client): waiting questions with Yes / No; one click sends that answer and reloads; the log shows the
 * answer, who and when; a 409 (someone answered first) shows the message AND reloads so the standing answer appears;
 * a viewer sees the questions but no buttons; nothing to show renders nothing.
 */
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';

const mockGet = jest.fn();
const mockAnswer = jest.fn();
jest.mock('../../../../services/clientDecisionApi', () => ({ getDecisions: (...a: unknown[]) => mockGet(...a), answerDecision: (...a: unknown[]) => mockAnswer(...a) }));

// eslint-disable-next-line import/first
import DecisionsCard from '../DecisionsCard';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const WAITING = { id: 'd1', question: 'Round retainage to the nearest dollar?', context: 'Affects pay application math', askedAt: '2026-11-24T00:00:00Z', answer: null, answeredBy: null, answeredAt: null };
const LOGGED = { id: 'd2', question: 'Pilot uses the Nov job list?', context: null, askedAt: '2026-11-20T00:00:00Z', answer: 'yes', answeredBy: 'Jordan Lee', answeredAt: '2026-11-24T10:00:00Z' };
const data = (over: Record<string, unknown> = {}) => ({ waiting: [WAITING], log: [LOGGED], canAnswer: true, ...over });

let container: HTMLDivElement;
let root: Root | undefined;
async function settle(): Promise<void> { for (let i = 0; i < 6; i += 1) await act(async () => { await Promise.resolve(); }); }
async function render(): Promise<void> {
  container = document.createElement('div');
  document.body.appendChild(container);
  await act(async () => { root = createRoot(container); root.render(<DecisionsCard />); });
  await settle();
}
const q = (sel: string) => container.querySelector(sel) as HTMLElement | null;
const button = (label: string) => container.querySelector(`button[aria-label="${label}"]`) as HTMLButtonElement | null;

beforeEach(() => { mockGet.mockResolvedValue(data()); mockAnswer.mockResolvedValue(undefined); });
afterEach(() => { act(() => root?.unmount()); container?.remove(); jest.clearAllMocks(); });

describe('EP2.4 DecisionsCard', () => {
  it('shows what is waiting with its context, and the log with the answer, who and when', async () => {
    await render();
    expect(q('[data-testid="decision-waiting"]')!.textContent).toContain('Affects pay application math');
    expect(q('[data-testid="decision-logged"]')!.textContent).toMatch(/Pilot uses the Nov job list\? Yes.*Jordan Lee/);
  });

  it('one click sends that answer for that decision, then reloads', async () => {
    mockGet.mockResolvedValueOnce(data()).mockResolvedValueOnce(data({ waiting: [], log: [{ ...WAITING, answer: 'no', answeredBy: 'Sam', answeredAt: '2026-11-30T10:00:00Z' }, LOGGED] }));
    await render();
    await act(async () => { button(`No: ${WAITING.question}`)!.click(); });
    await settle();
    expect(mockAnswer).toHaveBeenCalledWith('d1', 'no');
    expect(mockGet).toHaveBeenCalledTimes(2);
    expect(q('[data-testid="decision-waiting"]')).toBeNull();
    expect(container.textContent).toContain('Sam');
  });

  it('a 409 (a colleague answered first) says so and reloads to show the answer that stands', async () => {
    mockAnswer.mockRejectedValueOnce({ response: { status: 409, data: { error: 'This was already answered. The first answer stands.' } } });
    mockGet.mockResolvedValueOnce(data()).mockResolvedValueOnce(data({ waiting: [], log: [{ ...WAITING, answer: 'yes', answeredBy: 'Jordan Lee', answeredAt: '2026-11-30T10:00:00Z' }] }));
    await render();
    await act(async () => { button(`No: ${WAITING.question}`)!.click(); });
    await settle();
    expect(mockGet).toHaveBeenCalledTimes(2);
    expect(q('[data-testid="decision-logged"]')!.textContent).toMatch(/Round retainage.*Yes.*Jordan Lee/);
    // Nothing is waiting any more, and the message still explains why their "No" is not the answer on record.
    expect(q('[data-testid="decision-waiting"]')).toBeNull();
    expect(q('[data-testid="decision-note"]')!.textContent).toContain('already answered');
  });

  it('a refused answer is explained even when the reload leaves nothing at all to show (staff hid it meanwhile)', async () => {
    mockAnswer.mockRejectedValueOnce({ response: { status: 404, data: { error: 'Decision not found' } } });
    mockGet.mockResolvedValueOnce(data({ log: [] })).mockResolvedValueOnce({ waiting: [], log: [], canAnswer: true });
    await render();
    await act(async () => { button(`Yes: ${WAITING.question}`)!.click(); });
    await settle();
    expect(q('[data-testid="decision-note"]')!.textContent).toContain('Decision not found');
  });

  it('a viewer sees the question but no buttons; nothing at all renders nothing', async () => {
    mockGet.mockResolvedValueOnce(data({ canAnswer: false }));
    await render();
    expect(q('[data-testid="decision-waiting"]')).not.toBeNull();
    expect(button(`Yes: ${WAITING.question}`)).toBeNull();
    act(() => root?.unmount()); container.remove();
    mockGet.mockResolvedValueOnce({ waiting: [], log: [], canAnswer: true });
    await render();
    expect(q('[data-testid="client-decisions"]')).toBeNull();
  });
});
