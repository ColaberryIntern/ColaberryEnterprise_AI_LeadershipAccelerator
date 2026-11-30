/**
 * EP1.2 /ai-project chooses its page: switch off (or the status call failing) draws today's ClientPage
 * unchanged; switch on draws the portal shell with Home and only built screens in the navigation.
 */
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

const mockStatus = jest.fn();
const mockHome = jest.fn();
const mockFiles = jest.fn();
jest.mock('../../../services/clientPortalApi', () => ({
  getPortalStatus: (...a: unknown[]) => mockStatus(...a),
  getClientHome: (...a: unknown[]) => mockHome(...a),
  getClientFiles: (...a: unknown[]) => mockFiles(...a),
}));
jest.mock('../ClientPage', () => ({ __esModule: true, default: () => <div data-testid="old-client-page">today's page</div> }));
jest.mock('../../../contexts/ParticipantAuthContext', () => ({ useParticipantAuth: () => ({ logout: jest.fn() }) }));

// eslint-disable-next-line import/first
import ClientSite from '../ClientSite';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const HOME = {
  company: 'Northline Glass', stage: 'build', needed: [], nextMeeting: null,
  demo: { state: 'waiting', message: 'Your demo is being prepared.', commandCenterUrl: null, demoUrl: null, linkExpiresAt: null }, team: [], activity: [],
};

let container: HTMLDivElement;
let root: Root | undefined;
async function render(path = '/ai-project'): Promise<void> {
  container = document.createElement('div');
  document.body.appendChild(container);
  await act(async () => {
    root = createRoot(container);
    root.render(<MemoryRouter initialEntries={[path]}><Routes><Route path="/ai-project" element={<ClientSite />} /><Route path="/ai-project/:screen" element={<ClientSite />} /></Routes></MemoryRouter>);
  });
  for (let i = 0; i < 6; i += 1) await act(async () => { await Promise.resolve(); });
}
const q = (id: string) => container.querySelector(`[data-testid="${id}"]`);
afterEach(() => { act(() => root?.unmount()); container?.remove(); jest.clearAllMocks(); });

describe('EP1.2 ClientSite', () => {
  it('switch off: today\'s page, and Home is never requested', async () => {
    mockStatus.mockResolvedValue({ enabled: false });
    await render();
    expect(q('old-client-page')).not.toBeNull();
    expect(q('client-portal-nav')).toBeNull();
    expect(mockHome).not.toHaveBeenCalled();
  });

  it('switch on: the portal shell with Home, company name in the header', async () => {
    mockStatus.mockResolvedValue({ enabled: true });
    mockHome.mockResolvedValue(HOME);
    await render();
    expect(q('old-client-page')).toBeNull();
    expect(q('client-home')).not.toBeNull();
    expect(container.textContent).toContain('Northline Glass');
  });

  it('the portal shell carries the Colaberry Enterprise accent; today\'s page does not', async () => {
    mockStatus.mockResolvedValue({ enabled: true });
    mockHome.mockResolvedValue(HOME);
    await render();
    const shell = q('client-portal') as HTMLElement;
    expect(shell.getAttribute('data-brand')).toBe('enterprise');
    expect(shell.style.getPropertyValue('--brand-accent')).toBe('var(--blue-600, #2E6A86)');
    act(() => root?.unmount()); container.remove();
    mockStatus.mockResolvedValue({ enabled: false });
    await render();
    expect(q('client-portal')).toBeNull();
  });

  it('only built screens are in the navigation; an unbuilt screen URL falls back to Home', async () => {
    mockStatus.mockResolvedValue({ enabled: true });
    mockHome.mockResolvedValue(HOME);
    await render('/ai-project/nope');
    const links = Array.from(q('client-portal-nav')!.querySelectorAll('a')).map((a) => a.textContent);
    expect(links).toEqual(['Home', 'Project and demo', 'Meetings', 'Files and requests', 'Discovery questions', 'Proposal and decisions', 'Feedback and issues', 'Contract and billing', 'Team and access', 'AI training']);
    expect(q('client-home')).not.toBeNull();
  });
  it('EP1.5: the role from portal-status reaches the Files screen (viewer: no upload; contributor: upload)', async () => {
    mockFiles.mockResolvedValue({ requests: [{ id: 'r1', title: 'Pay apps', detail: null, ownerName: null, dueOn: null, status: 'open', files: [] }], shared: [], uploads: [] });
    mockStatus.mockResolvedValue({ enabled: true, role: 'viewer', company: 'Northline Glass' });
    await render('/ai-project/files');
    expect(q('client-files')).not.toBeNull();
    expect(container.textContent).toContain('Northline Glass · AI project'); // header name from portal-status, not from Home
    expect(Array.from(container.querySelectorAll('button')).some((b) => b.textContent === 'Upload')).toBe(false);
    act(() => root?.unmount()); container.remove();
    mockStatus.mockResolvedValue({ enabled: true, role: 'contributor' });
    await render('/ai-project/files');
    expect(Array.from(container.querySelectorAll('button')).some((b) => b.textContent === 'Upload')).toBe(true);
  });
});
