/**
 * EP3.2 AI training (client): seats in use against the count; who is learning with rung, readiness and streak; who is
 * waiting for a seat; "Open AI training" goes to the training; an admin invites (sent, or waiting when seats are full,
 * with a new key after success and the SAME key after a failure); a non-admin sees no invite form.
 */
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';

const mockGet = jest.fn();
const mockInvite = jest.fn();
jest.mock('../../../../services/clientTrainingApi', () => ({ getTraining: (...a: unknown[]) => mockGet(...a), inviteToTraining: (...a: unknown[]) => mockInvite(...a) }));

// eslint-disable-next-line import/first
import TrainingScreen from '../TrainingScreen';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const DATA = {
  seats: 5, seatsUsed: 2, canInvite: true, trainingUrl: '/portal/today',
  learners: [{ name: 'Jordan Lee', rung: 'AI Enabled II', readiness: 64, streak: 3 }, { name: 'Sam Okafor', rung: 'AI Aware I', readiness: 10, streak: 0 }],
  waiting: [{ id: 'w1', email: 'dana@client.test', requestedAt: '2026-11-30T10:00:00Z' }],
};

let container: HTMLDivElement;
let root: Root | undefined;
async function settle(): Promise<void> { for (let i = 0; i < 6; i += 1) await act(async () => { await Promise.resolve(); }); }
async function render(): Promise<void> {
  container = document.createElement('div');
  document.body.appendChild(container);
  await act(async () => { root = createRoot(container); root.render(<TrainingScreen />); });
  await settle();
}
const q = (sel: string) => container.querySelector(sel) as HTMLElement | null;
const button = (text: string) => Array.from(container.querySelectorAll('button')).find((b) => b.textContent === text) as HTMLButtonElement;
function type(el: HTMLInputElement, value: string): void {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, value);
  el.dispatchEvent(new Event('input', { bubbles: true }));
}

beforeEach(() => { mockGet.mockResolvedValue(DATA); mockInvite.mockResolvedValue({ status: 'sent' }); });
afterEach(() => { act(() => root?.unmount()); container?.remove(); jest.clearAllMocks(); });

describe('EP3.2 TrainingScreen', () => {
  it('seats in use, the learners with their progress, who is waiting, and the way into the training', async () => {
    await render();
    expect(q('[data-testid="training-seats"]')!.textContent).toContain('2 / 5');
    const learners = Array.from(container.querySelectorAll('[data-testid="learner"]')).map((l) => l.textContent);
    expect(learners[0]).toContain('AI Enabled II · readiness 64% · 3 day streak');
    expect(learners[1]).not.toContain('streak');
    expect(q('[data-testid="training-waiting"]')!.textContent).toContain('dana@client.test');
    expect((q('[data-testid="training-go"] a') as HTMLAnchorElement).getAttribute('href')).toBe('/portal/today');
  });

  it('an admin invites: "sent", or "waiting for a seat" when full; a new key after success', async () => {
    mockInvite.mockResolvedValueOnce({ status: 'sent' }).mockResolvedValueOnce({ status: 'pending' });
    await render();
    await act(async () => { type(q('[aria-label="Colleague\'s work email"]') as HTMLInputElement, 'lee@client.test'); });
    await act(async () => { button('Invite to training').click(); });
    await settle();
    expect(q('[data-testid="training-invite"] [role="status"]')!.textContent).toContain('Invite sent');
    await act(async () => { type(q('[aria-label="Colleague\'s work email"]') as HTMLInputElement, 'kim@client.test'); });
    await act(async () => { button('Invite to training').click(); });
    await settle();
    expect(q('[data-testid="training-invite"] [role="status"]')!.textContent).toContain('waiting for Colaberry to approve a seat');
    expect(mockInvite.mock.calls[1][1]).not.toBe(mockInvite.mock.calls[0][1]);
    expect(mockGet).toHaveBeenCalledTimes(3);
  });

  it('a failed invite keeps the email and resends with the SAME key; a non-admin sees no invite form', async () => {
    mockInvite.mockRejectedValueOnce({ response: { data: { error: 'That colleague is already learning' } } });
    await render();
    await act(async () => { type(q('[aria-label="Colleague\'s work email"]') as HTMLInputElement, 'sam@client.test'); });
    await act(async () => { button('Invite to training').click(); });
    await settle();
    expect(q('[data-testid="training-invite"] [role="alert"]')!.textContent).toContain('already learning');
    expect((q('[aria-label="Colleague\'s work email"]') as HTMLInputElement).value).toBe('sam@client.test');
    await act(async () => { button('Invite to training').click(); });
    await settle();
    expect(mockInvite.mock.calls[1][1]).toBe(mockInvite.mock.calls[0][1]);
    act(() => root?.unmount()); container.remove();
    mockGet.mockResolvedValueOnce({ ...DATA, canInvite: false });
    await render();
    expect(q('[data-testid="training-invite"]')).toBeNull();
  });
});
