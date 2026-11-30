/** W45: an Enterprise Client's home - their details, steps, meeting, Command Center and demo. */
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';
import { MemoryRouter } from 'react-router-dom';

const mockGet = jest.fn();
jest.mock('../../../../services/orgApi', () => ({ getOrgClientOverview: (...a: unknown[]) => mockGet(...a) }));
// The shell fetches settings, avatars and more; the page is what is under test.
jest.mock('../../today/PortalShell', () => ({ __esModule: true, default: ({ children }: { children: React.ReactNode }) => <div>{children}</div> }));

// eslint-disable-next-line import/first
import ClientPage from '../ClientPage';
// eslint-disable-next-line import/first
import { defaultLanding } from '../../portalLanding';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root | undefined;
async function render(): Promise<void> {
  container = document.createElement('div');
  document.body.appendChild(container);
  await act(async () => { root = createRoot(container); root.render(<MemoryRouter><ClientPage /></MemoryRouter>); });
  for (let i = 0; i < 4; i += 1) await act(async () => { await Promise.resolve(); });
}
afterEach(() => { act(() => root?.unmount()); container?.remove(); mockGet.mockReset(); });

const OVERVIEW = {
  client: { company: 'Brightline Freight', name: 'Dana Reyes', role: 'COO', process: 'Dispatchers re-key orders.', people: 4, hoursPerWeek: 20, hoursPerYear: 1040, startTiming: 'This quarter' },
  steps: [
    { key: 'booked', label: 'Demo pilot booked', state: 'done', at: '2026-11-29T23:53:00Z' },
    { key: 'interview', label: 'Your 10-minute AI interview', state: 'done', at: '2026-11-30T00:10:00Z' },
    { key: 'build', label: 'Your Command Center and demo', state: 'done', at: null },
    { key: 'meeting', label: 'Your meeting with Ali', state: 'current', at: '2026-12-02T16:00:00Z' },
    { key: 'options', label: 'Pilot options for your team', state: 'next', at: null },
    { key: 'proposal', label: 'Your proposal', state: 'next', at: null },
  ],
  meeting: { start: '2026-12-02T16:00:00Z', link: 'https://meet.example/abc' },
  demo: { state: 'ready', message: 'Your Command Center and demo are ready.', commandCenterUrl: 'https://x/cc/', demoUrl: 'https://x/cc/demo/', linkExpiresAt: null },
};
const hrefs = () => [...container.querySelectorAll('a')].map((a) => [a.textContent?.trim(), a.getAttribute('href')]);

describe('ClientPage', () => {
  it('ready: company, both buttons, the meeting in Central time, what they told us, and the way to training', async () => {
    mockGet.mockResolvedValue(OVERVIEW);
    await render();
    const text = container.textContent || '';
    expect(text).toContain('Brightline Freight');
    expect(hrefs()).toEqual(expect.arrayContaining([
      ['Open Command Center', 'https://x/cc/'],
      ['Open demo', 'https://x/cc/demo/'],
      ['Join link', 'https://meet.example/abc'],
      ['Invite your team', '/portal/company#invite'],
      ['Open the training', '/portal/today'],
    ]));
    expect(text).toContain('Wed, Dec 2, 10:00 AM CT');
    expect(text).toContain('1,040');
    expect(text).toContain('Dispatchers re-key orders.');
    expect([...container.querySelectorAll('[data-testid="client-steps"] li')].map((l) => l.getAttribute('data-state'))).toEqual(['done', 'done', 'done', 'current', 'next', 'next']);
  });

  it('building: the message and no Command Center or demo buttons; no meeting yet says so', async () => {
    mockGet.mockResolvedValue({ ...OVERVIEW, meeting: null, demo: { state: 'building', message: 'We are building it.', commandCenterUrl: null, demoUrl: null, linkExpiresAt: null } });
    await render();
    expect(container.textContent).toContain('We are building it.');
    expect(container.textContent).toContain('Not booked yet.');
    expect(hrefs().map((h) => h[0])).not.toEqual(expect.arrayContaining(['Open Command Center']));
  });

  it('an account with no demo pilot gets a pointer to its training', async () => {
    mockGet.mockResolvedValue(null);
    await render();
    expect(container.querySelector('[data-testid="client-none"]')).not.toBeNull();
    expect(hrefs()).toEqual([['Go to your training', '/portal/today']]);
  });

  it('a failed read says so, and still points to training', async () => {
    mockGet.mockRejectedValue(new Error('500'));
    await render();
    expect(container.textContent).toContain('couldn');
    expect(hrefs()).toEqual([['Go to your training', '/portal/today']]);
  });
});

describe('defaultLanding (where sign-in goes when the link names no page)', () => {
  it('an Enterprise Client lands on their build dashboard', () => {
    expect(defaultLanding({ account: { org: { is_enterprise_client: true } } })).toBe('/portal/client');
  });
  it.each([
    ['a business account with no demo pilot', { account: { org: { is_enterprise_client: false } } }],
    ['an account with no company', { account: { org: null } }],
    ['a failed settings read', null],
  ])('%s lands on Today', (_n, s) => {
    expect(defaultLanding(s as any)).toBe('/portal/today');
  });
});
