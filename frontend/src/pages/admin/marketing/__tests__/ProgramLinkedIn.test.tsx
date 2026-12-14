import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';
import ProgramLinkedIn from '../ProgramLinkedIn';
import * as apiModule from '../../../../services/brandContentApi';

/** BE1.5: the LinkedIn banner (7-day rule) and the account binding on the Content program tab. */

jest.mock('../../../../services/brandContentApi', () => {
  const actual = jest.requireActual('../../../../services/brandContentApi');
  return { ...actual, getLinkedInStatus: jest.fn(), saveProgram: jest.fn() };
});

const api = apiModule as jest.Mocked<typeof apiModule>;
const BRAND = '280162e1-3e36-434a-a23c-342545777e1b';
const A = { id: 'acc-1', display_name: 'Ali Muwwakkil' };
const B = { id: 'acc-2', display_name: 'Second' };

const status = (over: Partial<apiModule.LinkedInStatus>): apiModule.LinkedInStatus => ({
  account: { ...A, status: 'connected', connected_by: 'admin-ali', access_token_expires_at: '2026-12-18T18:00:00Z' },
  bound: false, choices: [A], verdict: { kind: 'ok', daysLeft: 30 }, line: 'LinkedIn (Ali Muwwakkil) is connected; access ends in 30 days.',
  ...over,
});

let host: HTMLDivElement;
let root: Root;
const flush = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const q = (sel: string) => host.querySelector(sel) as HTMLElement | null;

async function mount(onBound?: () => void) {
  await act(async () => { root.render(<ProgramLinkedIn brandId={BRAND} onBound={onBound} />); });
  await flush();
}

beforeEach(() => {
  jest.resetAllMocks();
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => { act(() => root.unmount()); host.remove(); });

describe('ProgramLinkedIn (BE1.5)', () => {
  it('connected and far from expiry: a green line, no reconnect button, no select', async () => {
    api.getLinkedInStatus.mockResolvedValue(status({}));
    await mount();
    const banner = q('[data-testid="linkedin-banner"]')!;
    expect(banner.className).toContain('alert-success');
    expect(banner.textContent).toContain('access ends in 30 days');
    expect(banner.querySelector('a')).toBeNull();
    expect(q('#cp-li-account')).toBeNull();
  });

  it('7 days out: a warning banner with a Reconnect link to the brand\'s Channels tab', async () => {
    api.getLinkedInStatus.mockResolvedValue(status({ verdict: { kind: 'expiring', daysLeft: 7 }, line: 'LinkedIn (Ali Muwwakkil) access ends in 7 days. Reconnect it before then.' }));
    await mount();
    const banner = q('[data-testid="linkedin-banner"]')!;
    expect(banner.className).toContain('alert-warning');
    const link = banner.querySelector('a')!;
    expect(link.textContent).toBe('Reconnect');
    expect(link.getAttribute('href')).toBe(`/admin/marketing/brands?brand=${BRAND}&tab=channels`);
  });

  it('needs_reconnect is red; no account offers Connect LinkedIn', async () => {
    api.getLinkedInStatus.mockResolvedValueOnce(status({ verdict: { kind: 'needs_reconnect', daysLeft: null }, line: 'x' }));
    await mount();
    expect(q('[data-testid="linkedin-banner"]')!.className).toContain('alert-danger');
    api.getLinkedInStatus.mockResolvedValueOnce(status({ account: null, choices: [], verdict: { kind: 'no_account' }, line: 'No LinkedIn account is connected to this brand.' }));
    act(() => root.unmount());
    root = createRoot(host);
    await mount();
    expect(q('[data-testid="linkedin-banner"] a')!.textContent).toBe('Connect LinkedIn');
  });

  it('two accounts: choosing one saves only channel_account_id, reloads, and tells the panel', async () => {
    api.getLinkedInStatus
      .mockResolvedValueOnce(status({ account: null, choices: [A, B], verdict: { kind: 'no_account' }, line: 'No LinkedIn account is connected to this brand.' }))
      .mockResolvedValueOnce(status({ account: { ...B, status: 'connected', connected_by: null, access_token_expires_at: null }, bound: true, choices: [A, B] }));
    api.saveProgram.mockResolvedValue({ program: {} as apiModule.Program, changed: ['channel_account_id'] });
    const onBound = jest.fn();
    await mount(onBound);
    const select = q('#cp-li-account') as HTMLSelectElement;
    expect(select.value).toBe('');
    await act(async () => {
      select.value = 'acc-2';
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await flush();
    expect(api.saveProgram).toHaveBeenCalledWith(BRAND, { channel_account_id: 'acc-2' });
    expect(onBound).toHaveBeenCalledTimes(1);
    expect((q('#cp-li-account') as HTMLSelectElement).value).toBe('acc-2');
  });

  it('a refused bind shows the server\'s reason and does not call onBound', async () => {
    api.getLinkedInStatus.mockResolvedValue(status({ account: null, choices: [A, B], verdict: { kind: 'no_account' }, line: 'n' }));
    api.saveProgram.mockRejectedValue({ response: { status: 400, data: { error: 'That account is not a live LinkedIn member account on this brand' } } });
    const onBound = jest.fn();
    await mount(onBound);
    const select = q('#cp-li-account') as HTMLSelectElement;
    await act(async () => { select.value = 'acc-1'; select.dispatchEvent(new Event('change', { bubbles: true })); });
    await flush();
    expect(host.textContent).toContain('That account is not a live LinkedIn member account on this brand');
    expect(onBound).not.toHaveBeenCalled();
  });

  it('a failed status check is shown, not silent', async () => {
    api.getLinkedInStatus.mockRejectedValue(new Error('network'));
    await mount();
    expect(q('[data-testid="linkedin-error"]')!.textContent).toBe('Could not check the LinkedIn account.');
  });
});
