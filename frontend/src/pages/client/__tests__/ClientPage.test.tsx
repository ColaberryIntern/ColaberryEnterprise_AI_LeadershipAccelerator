/** W45: an Enterprise Client's home - their details, steps, meeting, Command Center and demo. */
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';
import { MemoryRouter } from 'react-router-dom';

const mockGet = jest.fn();
const mockInvite = jest.fn();
const mockDraft = jest.fn();
// CRA resets mock implementations before each test: no draft unless a test says so.
beforeEach(() => { mockDraft.mockResolvedValue(null); });
jest.mock('../../../services/orgApi', () => ({
  getOrgClientOverview: (...a: unknown[]) => mockGet(...a),
  inviteMembers: (...a: unknown[]) => mockInvite(...a),
  getIntakeDraft: () => mockDraft(),
}));

// eslint-disable-next-line import/first
import ClientPage from '../ClientPage';
// eslint-disable-next-line import/first
import { defaultLanding } from '../../portal/portalLanding';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root | undefined;
async function render(): Promise<void> {
  container = document.createElement('div');
  document.body.appendChild(container);
  await act(async () => { root = createRoot(container); root.render(<MemoryRouter><ClientPage /></MemoryRouter>); });
  for (let i = 0; i < 4; i += 1) await act(async () => { await Promise.resolve(); });
}
afterEach(() => { act(() => root?.unmount()); container?.remove(); mockGet.mockReset(); mockInvite.mockReset(); });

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
  demo: { state: 'ready', message: 'Your Command Center and demo are ready.', commandCenterUrl: null, demoUrl: 'https://x/cc/demo/', videoUrl: 'https://x/cc/walkthrough/', linkExpiresAt: null },
};
const hrefs = () => [...container.querySelectorAll('a')].map((a) => [a.textContent?.trim(), a.getAttribute('href')]);

describe('ClientPage', () => {
  it('W48: it is the client site, not the training portal: own frame, one button into the training', async () => {
    mockGet.mockResolvedValue(OVERVIEW);
    await render();
    expect(container.querySelector('[data-testid="client-site"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="go-training"]')!.getAttribute('href')).toBe('/portal/today');
    expect(container.textContent).toContain('Brightline Freight · AI project');
    // No portal menu items in the frame.
    for (const portalItem of ['Classroom', 'Community', 'Schedule']) expect(container.textContent).not.toContain(portalItem);
  });

  it('EP5.1: the client site wears the Enterprise brand (lockup and berry blue), not the training red', async () => {
    mockGet.mockResolvedValue(OVERVIEW);
    await render();
    const site = container.querySelector('[data-testid="client-site"]') as HTMLElement;
    expect(site.getAttribute('data-brand')).toBe('enterprise');
    expect(site.style.getPropertyValue('--brand-accent')).toBe('var(--blue-600, #2E6A86)');
    const header = container.querySelector('header')!;
    expect(header.querySelector('[data-enterprise-mark]')).not.toBeNull();
    expect(header.querySelector('.cbv2-lockup__tag')!.textContent).toBe('Enterprise');
    // The lockup's styles ship with the frame and are scoped to it, never global.
    const css = container.querySelector('style')!.textContent!;
    for (const rule of css.split('}').map((r) => r.trim()).filter(Boolean)) expect(rule.startsWith('[data-testid="client-site"]')).toBe(true);
  });

  it('W48: inviting a colleague happens on the client site', async () => {
    mockGet.mockResolvedValue(OVERVIEW);
    mockInvite.mockResolvedValue([{ email: 'pat@acme.test' }]);
    await render();
    const input = container.querySelector('#cp-invite-email') as HTMLInputElement;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    await act(async () => { setter.call(input, 'pat@acme.test'); input.dispatchEvent(new Event('input', { bubbles: true })); });
    const btn = [...container.querySelectorAll('[data-testid="client-invite"] button')][0] as HTMLButtonElement;
    await act(async () => { btn.click(); });
    for (let i = 0; i < 4; i += 1) await act(async () => { await Promise.resolve(); });
    expect(mockInvite).toHaveBeenCalledWith({ emails: ['pat@acme.test'] });
    expect(container.textContent).toContain('Invite sent to pat@acme.test.');
  });

  it('ready: company, both buttons, the meeting in Central time, what they told us, and the way to training', async () => {
    mockGet.mockResolvedValue(OVERVIEW);
    await render();
    const text = container.textContent || '';
    expect(text).toContain('Brightline Freight');
    // 2026-12-14: the preview card holds the miniature and two named doors, Open and Watch.
    const preview = container.querySelector('[data-testid="demo-preview"]')!;
    expect(preview.querySelector('[data-testid="demo-preview-picture"]')!.getAttribute('href')).toBe('https://x/cc/demo/');
    expect(preview.querySelector('[data-testid="demo-open"]')!.getAttribute('href')).toBe('https://x/cc/demo/');
    expect(preview.querySelector('[data-testid="demo-watch"]')!.getAttribute('href')).toBe('https://x/cc/walkthrough/');
    expect(preview.querySelector('[data-testid="demo-watch"]')!.textContent).toContain('Watch the walkthrough');
    expect(preview.querySelector('iframe')!.getAttribute('src')).toBe('https://x/cc/demo/');
    expect(preview.querySelector('iframe')!.getAttribute('sandbox')).toBe('allow-scripts');
    expect(preview.querySelector('iframe')!.getAttribute('aria-hidden')).toBe('true');
    expect(hrefs()).toEqual(expect.arrayContaining([
      ['Join link', 'https://meet.example/abc'],
      ['Open the training', '/portal/today'],
    ]));
    expect(hrefs().map((h) => h[0])).not.toContain('Open Command Center');
    expect(text).toContain('Wed, Dec 2, 10:00 AM CT');
    expect(text).toContain('1,040');
    expect(text).toContain('Dispatchers re-key orders.');
    expect([...container.querySelectorAll('[data-testid="client-steps"] li')].map((l) => l.getAttribute('data-state'))).toEqual(['done', 'done', 'done', 'current', 'next', 'next']);
  });

  it('a client whose server answer carries a Command Center link gets the button (2026-12-29)', async () => {
    mockGet.mockResolvedValue({ ...OVERVIEW, demo: { ...OVERVIEW.demo, commandCenterUrl: 'https://x/cc/' } });
    await render();
    expect(hrefs()).toEqual(expect.arrayContaining([['Open Command Center', 'https://x/cc/']]));
  });

  it('building: the message and no Command Center or demo buttons; no meeting yet says so', async () => {
    mockGet.mockResolvedValue({ ...OVERVIEW, meeting: null, demo: { state: 'building', message: 'We are building it.', commandCenterUrl: null, demoUrl: null, videoUrl: null, linkExpiresAt: null } });
    await render();
    expect(container.textContent).toContain('We are building it.');
    expect(container.textContent).toContain('Not booked yet.');
    expect(hrefs().map((h) => h[0])).not.toEqual(expect.arrayContaining(['Open Command Center']));
  });

  it('an account with no demo pilot gets a pointer to its training', async () => {
    mockGet.mockResolvedValue(null);
    await render();
    expect(container.querySelector('[data-testid="client-none"]')).not.toBeNull();
    expect(hrefs()).toEqual(expect.arrayContaining([['Go to your training', '/portal/today']]));
  });

  it('a failed read says so, and still points to training', async () => {
    mockGet.mockRejectedValue(new Error('500'));
    await render();
    expect(container.textContent).toContain('couldn');
    expect(hrefs()).toEqual(expect.arrayContaining([['Go to your training', '/portal/today']]));
    expect(mockDraft).not.toHaveBeenCalled();
  });

  it('SC9.2: no AI project yet but a draft intake from the card: "Finish your intake" instead of the pointer', async () => {
    mockGet.mockResolvedValue(null);
    mockDraft.mockResolvedValueOnce({ id: 'd-1', answers: { email: 'dana@example.com' }, missing: ['phone'], complete: false, promoted: false,
      steps: [{ key: 'process', done: true }, { key: 'figures', done: true }, { key: 'about', done: true }, { key: 'reach', done: false }] } as never);
    await render();
    expect(container.querySelector('[data-testid="client-intake"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="client-none"]')).toBeNull();
    expect(container.textContent).toContain('Finish your intake');
  });
});

describe('defaultLanding (where sign-in goes when the link names no page)', () => {
  it('an Enterprise Client lands on their own client site, outside the training (W48)', () => {
    expect(defaultLanding({ account: { org: { is_enterprise_client: true } } })).toBe('/ai-project');
  });
  it.each([
    ['a business account with no demo pilot', { account: { org: { is_enterprise_client: false } } }],
    ['an account with no company', { account: { org: null } }],
    ['a failed settings read', null],
  ])('%s lands on Today', (_n, s) => {
    expect(defaultLanding(s as any)).toBe('/portal/today');
  });
});
