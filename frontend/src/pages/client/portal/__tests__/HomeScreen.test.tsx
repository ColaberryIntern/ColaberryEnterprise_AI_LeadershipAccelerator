/**
 * EP1.2 Home: each card shows real content when there is some and its own empty state when not, the
 * demo buttons appear only when ready, and a failed load says so instead of a blank page.
 */
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';
import { MemoryRouter } from 'react-router-dom';

const mockHome = jest.fn();
jest.mock('../../../../services/clientPortalApi', () => ({ getClientHome: (...a: unknown[]) => mockHome(...a) }));

// eslint-disable-next-line import/first
import HomeScreen from '../HomeScreen';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const EMPTY = {
  company: 'Northline Glass', stage: 'discover', needed: [], nextMeeting: null,
  demo: { state: 'none', message: 'Your demo starts after your interview.', commandCenterUrl: null, demoUrl: null, videoUrl: null, linkExpiresAt: null }, team: [], activity: [],
};
const FULL = {
  ...EMPTY,
  stage: 'build',
  needed: [{ id: 'r1', title: 'Upload November pay applications', detail: null, ownerName: 'Dana', dueOn: '2026-12-04', status: 'open' }],
  nextMeeting: { id: 'm1', startsAt: '2026-12-03T21:00:00.000Z', endsAt: '2026-12-03T21:30:00.000Z', link: 'https://zoom.example/j/1' },
  demo: { state: 'ready', message: 'Your demo is ready.', commandCenterUrl: null, demoUrl: 'https://demo.example', videoUrl: 'https://watch.example/walkthrough/', linkExpiresAt: '2026-12-03T03:00:00Z' },
  team: [{ name: 'William', role: 'account_lead' }],
  activity: [{ kind: 'file', title: 'job list (Nov)', at: '2026-12-01T10:00:00.000Z' }],
};

let container: HTMLDivElement;
let root: Root | undefined;
async function render(): Promise<void> {
  container = document.createElement('div');
  document.body.appendChild(container);
  await act(async () => { root = createRoot(container); root.render(<MemoryRouter><HomeScreen /></MemoryRouter>); });
  for (let i = 0; i < 4; i += 1) await act(async () => { await Promise.resolve(); });
}
const q = (id: string) => container.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
afterEach(() => { act(() => root?.unmount()); container?.remove(); mockHome.mockReset(); });

describe('EP1.2 HomeScreen', () => {
  it('empty company: every card shows its empty state, no demo buttons', async () => {
    mockHome.mockResolvedValue(EMPTY);
    await render();
    expect(q('card-needed')!.textContent).toContain('Nothing needed from you right now.');
    expect(q('card-meeting')!.textContent).toContain('No meeting booked yet.');
    expect(q('card-team')!.textContent).toContain('Your team will appear here.');
    expect(q('card-activity')!.textContent).toContain('Nothing yet.');
    expect(q('card-demo')!.querySelectorAll('a')).toHaveLength(0);
    expect(q('card-stage')!.querySelector('[aria-current="step"]')!.textContent).toBe('Discover');
  });

  it('full company: needed item with due day and owner, join link, demo buttons, team, activity, stage', async () => {
    mockHome.mockResolvedValue(FULL);
    await render();
    expect(q('needed-item')!.textContent).toContain('Upload November pay applications');
    expect(q('needed-item')!.textContent).toContain('Due Fri, Dec 4 · owner: Dana');
    expect(q('card-meeting')!.querySelector('a')!.getAttribute('href')).toBe('https://zoom.example/j/1');
    // 2026-12-14: the picture, then two named doors. The picture's link is hidden from
    // assistive technology so Open is announced once, by name, not twice.
    const demoLinks = Array.from(q('card-demo')!.querySelectorAll('a')).map((a) => [a.getAttribute('data-testid'), a.getAttribute('href'), a.getAttribute('rel')]);
    expect(demoLinks).toEqual([
      ['demo-preview-picture', 'https://demo.example', 'noopener noreferrer'],
      ['demo-open', 'https://demo.example', 'noopener noreferrer'],
      ['demo-watch', 'https://watch.example/walkthrough/', 'noopener noreferrer'],
    ]);
    expect(q('demo-preview-picture')!.getAttribute('aria-hidden')).toBe('true');
    expect(q('demo-watch')!.textContent).toContain('Watch the walkthrough');
    expect(q('demo-watch')!.querySelector('svg')).not.toBeNull();
    expect(q('card-demo')!.querySelector('iframe')!.getAttribute('tabindex')).toBe('-1');
    expect(q('card-team')!.textContent).toContain('William');
    expect(q('card-team')!.textContent).toContain('Account lead');
    expect(q('card-activity')!.textContent).toContain('job list (Nov)');
    expect(q('card-stage')!.querySelector('[aria-current="step"]')!.textContent).toBe('Build');
    expect(q('card-stage')!.querySelectorAll('[data-state="done"]')).toHaveLength(2);
  });

  it('the Command Center button shows only when the server sends its link (2026-12-29)', async () => {
    mockHome.mockResolvedValue(FULL);
    await render();
    expect(q('command-center-link')).toBeNull();
    act(() => root?.unmount()); container.remove();
    mockHome.mockResolvedValue({ ...FULL, demo: { ...FULL.demo, commandCenterUrl: 'https://cc.example' } });
    await render();
    const a = q('command-center-link')!.querySelector('a')!;
    expect([a.textContent, a.getAttribute('href'), a.getAttribute('target'), a.getAttribute('rel')]).toEqual(['Open Command Center', 'https://cc.example', '_blank', 'noopener noreferrer']);
  });

  it('a demo that is not ready shows no buttons, even if links are present', async () => {
    mockHome.mockResolvedValue({ ...FULL, demo: { ...FULL.demo, commandCenterUrl: 'https://cc.example', state: 'building', message: 'Your demo is being rebuilt.' } });
    await render();
    expect(q('card-demo')!.querySelectorAll('a')).toHaveLength(0);
    expect(q('card-demo')!.textContent).toContain('Your demo is being rebuilt.');
  });

  it('a failed load shows a message, not a blank page', async () => {
    mockHome.mockRejectedValue(new Error('500'));
    await render();
    expect(q('home-error')).not.toBeNull();
  });

  it('client copy never says "free"', async () => {
    mockHome.mockResolvedValue(FULL);
    await render();
    expect(container.textContent!.toLowerCase()).not.toMatch(/\bfree\b/);
  });
});

describe('EV1.2 HomeScreen by engagement', () => {
  it('a Train client sees its promise line, no pilot stage and no demo card', async () => {
    mockHome.mockResolvedValue({ ...FULL, engagement: 'train', promise: 'AI training for your people.', demo: null });
    await render();
    expect(q('home-promise')!.textContent).toBe('AI training for your people.');
    expect(q('card-stage')).toBeNull();
    expect(q('card-demo')).toBeNull();
    expect(q('client-home')!.getAttribute('data-engagement')).toBe('train');
  });

  it('a Guide client sees its program stage and no demo card; a Build client keeps both', async () => {
    mockHome.mockResolvedValue({ ...FULL, engagement: 'guide', promise: 'We guide your people.', demo: null });
    await render();
    expect(q('card-stage')!.textContent).toContain('Where your program stands');
    expect(q('card-demo')).toBeNull();
    act(() => root?.unmount()); container.remove();
    mockHome.mockResolvedValue({ ...FULL, engagement: 'build', promise: 'We build it.' });
    await render();
    expect(q('card-stage')!.textContent).toContain('Where your pilot stands');
    expect(q('card-demo')).not.toBeNull();
  });
});
