/**
 * SC1.3: /ali/connect as Ali sees it on his phone. Each of the page's states comes from the first API
 * call (401 sign in, 403 private, 404 not found when the flag is off), and the three Release 1 actions
 * work in one screen: a new lead source, a walk, and the QR. The API module is mocked; the backend
 * auth matrix lives in backend/src/routes/admin/__tests__/connectRoutes.test.ts.
 */
const mockFetchSources = jest.fn();
const mockCreateSource = jest.fn();
const mockStartWalk = jest.fn();
const mockActivate = jest.fn();
const mockQr = jest.fn();
jest.mock('../../../services/connectCardAdminApi', () => ({
  fetchSources: (...a: unknown[]) => mockFetchSources(...a),
  createSource: (...a: unknown[]) => mockCreateSource(...a),
  startWalk: (...a: unknown[]) => mockStartWalk(...a),
  activateSource: (...a: unknown[]) => mockActivate(...a),
  fetchQrSvg: (...a: unknown[]) => mockQr(...a),
  statusOf: (e: { response?: { status?: number } }) => e?.response?.status ?? 0,
  messageOf: (e: { response?: { status?: number; data?: { error?: string } } }) =>
    (e?.response?.status === 400 && e.response.data?.error) || 'That did not save. Try again.',
}));
const mockToday = jest.fn();
jest.mock('../../../services/connectCaptureApi', () => ({
  fetchToday: (...a: unknown[]) => mockToday(...a),
}));
jest.mock('../ConnectCaptureFlow', () => ({ __esModule: true, default: ({ mode }: { mode: string }) => require('react').createElement('div', { 'data-testid': 'flow' }, mode) }));

import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';
import ConnectCapturePage from '../ConnectCapturePage';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const src = (over: Record<string, unknown>) => ({
  id: '00000000-0000-4000-8000-000000000001', slug: 's', code: 'abc234', name: 'Printed business card', kind: 'standing',
  city: null, area: null, starts_on: null, ends_on: null, is_default: true, is_active: false,
  connect_url: 'https://enterprise.colaberry.ai/ali?s=abc234', ...over,
});
const CARD = src({});
const SUMMIT = src({ id: '00000000-0000-4000-8000-000000000002', code: 'sum777', name: 'DFW Summit', kind: 'event', is_default: false });
const WALK = src({ id: '00000000-0000-4000-8000-000000000003', code: 'wlk888', name: 'Deep Ellum walk, Dec 25, 2026', kind: 'walk', is_default: false });
const httpError = (status: number, error?: string) => Object.assign(new Error('x'), { response: { status, data: error ? { error } : {} } });

let container: HTMLDivElement;
let root: Root | null = null;

beforeEach(() => {
  jest.clearAllMocks();
  mockToday.mockRejectedValue(new Error('no counts'));
  container = document.createElement('div');
  document.body.appendChild(container);
  window.innerWidth = 390;
});
afterEach(() => {
  act(() => { root?.unmount(); });
  root = null;
  container.remove();
});

async function render(): Promise<void> {
  await act(async () => { root = createRoot(container); root.render(<ConnectCapturePage />); });
}
async function click(el: Element | null | undefined): Promise<void> {
  if (!el) throw new Error('element not found');
  await act(async () => { (el as HTMLElement).click(); });
}
function type(el: Element | null, value: string): void {
  if (!el) throw new Error('field not found');
  const proto = el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
  act(() => {
    Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(el, value);
    el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }));
  });
}
const button = (text: string) => Array.from(container.querySelectorAll('button')).find((b) => b.textContent?.includes(text));

describe('states from the first call', () => {
  it.each([
    [401, 'Sign in first'],
    [403, 'This page is private'],
    [404, 'Page not found'],
    [500, 'Could not load'],
  ])('%s shows "%s" and no tiles', async (status, heading) => {
    mockFetchSources.mockRejectedValueOnce(httpError(status));
    await render();
    expect(container.querySelector('h1')?.textContent).toBe(heading);
    expect(container.querySelector('.sc-tiles')).toBeNull();
  });

  it('sign in points at the admin login', async () => {
    mockFetchSources.mockRejectedValueOnce(httpError(401));
    await render();
    expect(container.querySelector('a')?.getAttribute('href')).toBe('/admin/login');
  });

  it('retry after an error loads the page', async () => {
    mockFetchSources.mockRejectedValueOnce(httpError(0)).mockResolvedValueOnce({ current: CARD, sources: [CARD] });
    await render();
    await click(button('Try again'));
    expect(container.querySelector('.sc-active b')?.textContent).toBe('Printed business card');
  });
});

describe('the page at 390 px', () => {
  beforeEach(() => mockFetchSources.mockResolvedValue({ current: CARD, sources: [CARD, SUMMIT] }));

  it('shows the active source, the six tiles (SC5.5 capture tiles first, Scan business card primary) and the private label', async () => {
    await render();
    expect(container.querySelector('.sc-active b')?.textContent).toBe('Printed business card');
    const tiles = Array.from(container.querySelectorAll('.sc-tile')).map((t) => t.querySelector('b')?.textContent);
    expect(tiles).toEqual(['Scan business card', 'Record meeting notes', 'Add contact', 'Show my QR code', 'New lead source', 'Start a walk']);
    expect(container.querySelector('.sc-main-action b')?.textContent).toBe('Scan business card');
    expect(container.querySelector('[aria-label="Today\'s connections"]')).toBeNull();
    expect(container.querySelector('.sc-private')?.textContent).toContain('private');
  });

  it('SC5.5: shows today\'s counts for the active source', async () => {
    mockToday.mockResolvedValue({ source: 'Printed business card', connections: 4, sent: 2, interested: 1 });
    await render();
    const kpis = Array.from(container.querySelectorAll('.sc-kpis div')).map((d) => d.textContent);
    expect(kpis).toEqual(['4connections', '2experiences sent', '1interested']);
  });

  it('SC5.5: each capture tile opens the capture flow in its mode', async () => {
    for (const [label, mode] of [['Scan business card', 'card'], ['Record meeting notes', 'voice'], ['Add contact', 'manual']]) {
      await render();
      await click(button(label));
      expect(container.querySelector('[data-testid="flow"]')?.textContent).toBe(mode);
      expect(container.querySelector('.sc-tiles')).toBeNull();
      act(() => { root?.unmount(); }); root = null;
    }
  });

  it('adds the scoped manifest while open and removes it on leave', async () => {
    await render();
    expect(document.querySelector('link[rel="manifest"]')?.getAttribute('href')).toBe('/ali-connect.webmanifest');
    act(() => { root?.unmount(); });
    root = null;
    expect(document.querySelector('link[rel="manifest"][href="/ali-connect.webmanifest"]')).toBeNull();
  });

  it('creates a lead source in one screen and makes it active', async () => {
    mockCreateSource.mockResolvedValueOnce({ source: SUMMIT, created: true });
    mockActivate.mockResolvedValueOnce({ source: SUMMIT });
    await render();
    await click(button('New lead source'));
    const submit = button('Create and use it') as HTMLButtonElement;
    expect(submit.disabled).toBe(true);
    type(container.querySelector('input[name="name"]'), '  DFW Summit ');
    type(container.querySelector('input[name="city"]'), 'Dallas');
    type(container.querySelector('input[name="starts_on"]'), '2027-01-15');
    mockFetchSources.mockResolvedValueOnce({ current: SUMMIT, sources: [CARD, SUMMIT] });
    await click(button('Create and use it'));
    expect(mockCreateSource).toHaveBeenCalledWith({ name: 'DFW Summit', kind: 'event', city: 'Dallas', starts_on: '2027-01-15' });
    expect(mockActivate).toHaveBeenCalledWith(SUMMIT.id);
    expect(container.querySelector('.sc-active b')?.textContent).toBe('DFW Summit');
    expect(container.querySelector('form')).toBeNull();
  });

  it('omits empty optional fields', async () => {
    mockCreateSource.mockResolvedValueOnce({ source: SUMMIT, created: false });
    mockActivate.mockResolvedValueOnce({ source: SUMMIT });
    await render();
    await click(button('New lead source'));
    type(container.querySelector('input[name="name"]'), 'Coffee with Sam');
    type(container.querySelector('select[name="kind"]'), 'meeting');
    await click(button('Create and use it'));
    expect(mockCreateSource).toHaveBeenCalledWith({ name: 'Coffee with Sam', kind: 'meeting' });
  });

  it('shows the server sentence on a 400 and keeps the form open', async () => {
    mockCreateSource.mockRejectedValueOnce(httpError(400, 'A name is required.'));
    await render();
    await click(button('New lead source'));
    type(container.querySelector('input[name="name"]'), 'x');
    await click(button('Create and use it'));
    expect(container.querySelector('[role="alert"]')?.textContent).toBe('A name is required.');
    expect(container.querySelector('form')).not.toBeNull();
    expect(mockActivate).not.toHaveBeenCalled();
  });

  it('a 500 shows a generic message, never the server body', async () => {
    mockCreateSource.mockRejectedValueOnce(httpError(500, 'SequelizeDatabaseError: secret'));
    await render();
    await click(button('New lead source'));
    type(container.querySelector('input[name="name"]'), 'x');
    await click(button('Create and use it'));
    expect(container.querySelector('[role="alert"]')?.textContent).toBe('That did not save. Try again.');
  });

  it('starts a walk from the area alone', async () => {
    mockStartWalk.mockResolvedValueOnce({ source: WALK, created: true });
    mockActivate.mockResolvedValueOnce({ source: WALK });
    await render();
    await click(button('Start a walk'));
    type(container.querySelector('input[name="area"]'), ' Deep Ellum ');
    mockFetchSources.mockResolvedValueOnce({ current: WALK, sources: [CARD, SUMMIT, WALK] });
    await click(button('Start walk'));
    expect(mockStartWalk).toHaveBeenCalledWith('Deep Ellum');
    expect(container.querySelector('.sc-active b')?.textContent).toBe('Deep Ellum walk, Dec 25, 2026');
  });

  it('cancel closes the form without a call', async () => {
    await render();
    await click(button('Start a walk'));
    await click(button('Cancel'));
    expect(container.querySelector('form')).toBeNull();
    expect(mockStartWalk).not.toHaveBeenCalled();
  });

  it('makes a listed source active; the default has no Use button', async () => {
    mockActivate.mockResolvedValueOnce({ source: SUMMIT });
    await render();
    const uses = Array.from(container.querySelectorAll('.sc-list button'));
    expect(uses).toHaveLength(1);
    mockFetchSources.mockResolvedValueOnce({ current: SUMMIT, sources: [CARD, SUMMIT] });
    await click(uses[0]);
    expect(mockActivate).toHaveBeenCalledWith(SUMMIT.id);
    expect(container.querySelector('.sc-active b')?.textContent).toBe('DFW Summit');
  });

  it('the printed-card default never offers Use, even when another source is active', async () => {
    mockFetchSources.mockReset().mockResolvedValue({ current: SUMMIT, sources: [CARD, SUMMIT, WALK] });
    await render();
    const rows = Array.from(container.querySelectorAll('.sc-list li'));
    expect(rows[0].textContent).toContain('Printed business card');
    expect(rows[0].querySelector('button')).toBeNull();
    expect(rows[1].querySelector('.sc-tag')?.textContent).toBe('In use');
    expect(rows[2].querySelector('button')?.textContent).toBe('Use');
  });

  it('a failed activate says so', async () => {
    mockActivate.mockRejectedValueOnce(httpError(403));
    await render();
    await click(container.querySelector('.sc-list button'));
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('could not be made active');
  });

  it('shows the QR full screen as an image, then closes on Escape', async () => {
    mockQr.mockResolvedValueOnce('<svg xmlns="http://www.w3.org/2000/svg"><path d="M0 0h1"/></svg>');
    await render();
    await click(button('Show my QR'));
    const img = container.querySelector('.sc-qr img');
    expect(mockQr).toHaveBeenCalledWith(CARD.id);
    expect(img?.getAttribute('src')).toMatch(/^data:image\/svg\+xml;charset=utf-8,%3Csvg/);
    expect(container.querySelector('.sc-qr svg')).toBeNull();
    expect(container.querySelector('.sc-qr')?.textContent).toContain(CARD.connect_url);
    await act(async () => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); });
    expect(container.querySelector('.sc-qr')).toBeNull();
  });

  it('a QR that fails to load says so', async () => {
    mockQr.mockRejectedValueOnce(httpError(500));
    await render();
    await click(button('Show my QR'));
    expect(container.querySelector('.sc-qr [role="alert"]')).not.toBeNull();
    expect(container.querySelector('.sc-qr img')).toBeNull();
  });
});
