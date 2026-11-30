/**
 * EP2.1 Discovery questions (client): section cards with progress and status; the editor opens on the first
 * section still yours to answer; typing saves after a pause in ONE request carrying every changed answer; a
 * failed save keeps the text, says so and does not retry on its own; a section that is someone else's is read
 * only with no hand-off; hand-off calls the API and reloads; nothing sent yet shows a calm empty state.
 */
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';

const mockGet = jest.fn();
const mockSave = jest.fn();
const mockHand = jest.fn();
jest.mock('../../../../services/clientDiscoveryApi', () => ({
  getDiscovery: (...a: unknown[]) => mockGet(...a), saveDiscoveryAnswers: (...a: unknown[]) => mockSave(...a), handDiscoverySection: (...a: unknown[]) => mockHand(...a),
}));

/* eslint-disable import/first */
import DiscoveryScreen from '../DiscoveryScreen';
import { sectionStatus } from '../discoveryParts';
import { DEBOUNCE_MS } from '../useSectionAutosave';
/* eslint-enable import/first */

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const qs = (prefix: string, answers: string[]) => answers.map((answer, i) => ({ id: `${prefix}${i + 1}`, text: `Question ${prefix}${i + 1}?`, answer, updatedAt: null }));
const DATA = {
  people: [{ enrollmentId: 'me', name: 'Jordan Lee' }, { enrollmentId: 'sam', name: 'Sam Okafor' }],
  questionnaires: [{
    id: 'qn1', title: 'Discovery questions', status: 'open',
    sections: [
      { id: 's1', title: 'Business process', assignee: { enrollmentId: 'me', name: 'Jordan Lee' }, questions: qs('bp', ['Dispatch', 'Two people']), answered: 2, total: 2, canEdit: true },
      { id: 's2', title: 'Data and systems', assignee: null, questions: qs('ds', ['', '']), answered: 0, total: 2, canEdit: true },
      { id: 's3', title: 'People and rollout', assignee: { enrollmentId: 'sam', name: 'Sam Okafor' }, questions: qs('pr', ['Ops team']), answered: 1, total: 1, canEdit: false },
    ],
  }],
};

let container: HTMLDivElement;
let root: Root | undefined;
async function settle(): Promise<void> { for (let i = 0; i < 6; i += 1) await act(async () => { await Promise.resolve(); }); }
async function render(): Promise<void> {
  container = document.createElement('div');
  document.body.appendChild(container);
  await act(async () => { root = createRoot(container); root.render(<DiscoveryScreen />); });
  await settle();
}
const q = (sel: string) => container.querySelector(sel) as HTMLElement | null;
const all = (sel: string) => Array.from(container.querySelectorAll(sel)) as HTMLElement[];
function type(el: HTMLTextAreaElement, value: string): void {
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(el, value);
  el.dispatchEvent(new Event('input', { bubbles: true }));
}
async function wait(ms: number): Promise<void> { await act(async () => { jest.advanceTimersByTime(ms); }); await settle(); }

beforeEach(() => { jest.useFakeTimers(); mockGet.mockResolvedValue(DATA); mockSave.mockResolvedValue({ savedAt: '2026-12-01T16:42:00.000Z' }); mockHand.mockResolvedValue(undefined); });
afterEach(() => { act(() => root?.unmount()); container?.remove(); jest.clearAllMocks(); jest.useRealTimers(); });

describe('EP2.1 DiscoveryScreen', () => {
  it('one card per section with who has it, progress and status; opens on the first section still to answer', async () => {
    await render();
    const cards = all('[data-testid="discovery-section-card"]');
    expect(cards.map((c) => c.textContent)).toEqual([
      expect.stringContaining('Done'), expect.stringContaining('2 open'), expect.stringContaining('Done'),
    ]);
    expect(cards[0].textContent).toContain('Jordan Lee · 2 of 2');
    expect(cards[1].textContent).toContain('Not handed to anyone yet · 0 of 2');
    expect(q('[data-testid="discovery-editor"] h2')!.textContent).toBe('Data and systems');
    expect(sectionStatus({ answered: 1, total: 3 })).toEqual({ label: 'In progress', tone: 'info' });
  });

  it('typing saves after a pause, in one request carrying every changed answer', async () => {
    await render();
    const [a, b] = all('[data-testid="answer"]') as HTMLTextAreaElement[];
    await act(async () => { type(a, 'SAP and Excel'); });
    await wait(DEBOUNCE_MS / 2);
    await act(async () => { type(b, 'Yes, CSV'); });
    expect(mockSave).not.toHaveBeenCalled();
    expect(q('[data-testid="save-state"]')!.textContent).toBe('Saving soon...');
    await wait(DEBOUNCE_MS);
    expect(mockSave).toHaveBeenCalledTimes(1);
    expect(mockSave).toHaveBeenCalledWith('s2', [{ questionId: 'ds1', answer: 'SAP and Excel' }, { questionId: 'ds2', answer: 'Yes, CSV' }]);
    expect(q('[data-testid="save-state"]')!.textContent).toMatch(/^Saved at /);
  });

  it('a failed save keeps the text, says so, and does not retry by itself; the next keystroke sends it again', async () => {
    mockSave.mockRejectedValueOnce(new Error('offline'));
    await render();
    const [a] = all('[data-testid="answer"]') as HTMLTextAreaElement[];
    await act(async () => { type(a, 'SAP'); });
    await wait(DEBOUNCE_MS);
    expect(q('[data-testid="save-state"]')!.textContent).toMatch(/^Not saved yet/);
    expect(a.value).toBe('SAP');
    await wait(DEBOUNCE_MS * 10);
    expect(mockSave).toHaveBeenCalledTimes(1);
    await act(async () => { type(a, 'SAP and Excel'); });
    await wait(DEBOUNCE_MS);
    expect(mockSave).toHaveBeenCalledTimes(2);
    expect(mockSave.mock.calls[1][1]).toEqual([{ questionId: 'ds1', answer: 'SAP and Excel' }]);
  });

  it('switching to another section and back keeps what was typed, and the card count moves as you answer (verifier repro)', async () => {
    await render();
    const [a] = all('[data-testid="answer"]') as HTMLTextAreaElement[];
    await act(async () => { type(a, 'SAP and Excel'); });
    expect(all('[data-testid="discovery-section-card"]')[1].textContent).toContain('1 of 2');
    await wait(DEBOUNCE_MS);
    expect(mockSave).toHaveBeenCalledTimes(1);
    await act(async () => { all('[data-testid="discovery-section-card"]')[0].click(); });
    await act(async () => { all('[data-testid="discovery-section-card"]')[1].click(); });
    expect(q('[data-testid="discovery-editor"] h2')!.textContent).toBe('Data and systems');
    expect((all('[data-testid="answer"]')[0] as HTMLTextAreaElement).value).toBe('SAP and Excel');
    expect(all('[data-testid="discovery-section-card"]')[1].textContent).not.toContain('0 of 2');
    expect(mockGet).toHaveBeenCalledTimes(1);
  });

  it('answering every question of the open section does not make the editor jump to the next section', async () => {
    await render();
    const [a, b] = all('[data-testid="answer"]') as HTMLTextAreaElement[];
    await act(async () => { type(a, 'SAP'); });
    await act(async () => { type(b, 'CSV'); });
    expect(q('[data-testid="discovery-editor"] h2')!.textContent).toBe('Data and systems');
    expect(all('[data-testid="discovery-section-card"]')[1].textContent).toContain('Done');
  });

  it('a save the server refuses (handed on or closed) says so, not "check your connection"', async () => {
    mockSave.mockRejectedValueOnce({ response: { status: 409 } });
    await render();
    const [a] = all('[data-testid="answer"]') as HTMLTextAreaElement[];
    await act(async () => { type(a, 'SAP'); });
    await wait(DEBOUNCE_MS);
    expect(q('[data-testid="save-state"]')!.textContent).toMatch(/handed on or closed/);
  });

  it('someone else\'s section is read only, with their answers and no hand-off', async () => {
    await render();
    await act(async () => { all('[data-testid="discovery-section-card"]')[2].click(); });
    expect(q('[data-testid="read-only-note"]')!.textContent).toContain('Sam Okafor is answering this section.');
    expect(all('[data-testid="answer"]')).toHaveLength(0);
    expect(q('[data-testid="discovery-editor"]')!.textContent).toContain('Ops team');
    expect(q('[data-testid="hand-to"]')).toBeNull();
  });

  it('hand to someone else calls the API for this section and reloads', async () => {
    await render();
    const sel = q('[data-testid="hand-to"] select') as HTMLSelectElement;
    await act(async () => { sel.value = 'sam'; sel.dispatchEvent(new Event('change', { bubbles: true })); });
    await act(async () => { (q('[data-testid="hand-to"] button') as HTMLButtonElement).click(); });
    await settle();
    expect(mockHand).toHaveBeenCalledWith('s2', 'sam');
    expect(mockGet).toHaveBeenCalledTimes(2);
  });

  it('nothing sent yet: a calm empty state; a load failure: a plain message', async () => {
    mockGet.mockResolvedValueOnce({ questionnaires: [], people: [] });
    await render();
    expect(q('[data-testid="discovery-empty"]')!.textContent).toContain('will appear here');
    act(() => root?.unmount()); container.remove();
    mockGet.mockRejectedValueOnce(new Error('500'));
    await render();
    expect(q('[data-testid="discovery-error"]')).not.toBeNull();
  });
});
