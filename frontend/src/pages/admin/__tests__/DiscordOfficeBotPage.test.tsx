// WC2.0 (CC-20261205-sch1): the owner-only Discord office bot form. The token is sent as botSecret, cleared from the
// page once saved, never prefilled, and only the last 4 are ever shown. Non-owners see nothing and make no call.
jest.mock('../../../utils/api', () => ({ __esModule: true, default: { get: jest.fn(), put: jest.fn(), post: jest.fn(), delete: jest.fn() } }));
const mockOwner = jest.fn();
jest.mock('../../../hooks/useCoryAvailable', () => ({ useCoryAvailable: () => mockOwner() }));

/* eslint-disable import/first */
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';
import api from '../../../utils/api';
import DiscordOfficeBotPage, { gatewayLine } from '../DiscordOfficeBotPage';
/* eslint-enable import/first */

const get = api.get as jest.Mock, put = api.put as jest.Mock, post = api.post as jest.Mock, del = api.delete as jest.Mock;
const TOKEN = 'fake-office-bot-secret-for-tests_' + 'x'.repeat(24) + '-wxyz'; // NOT token-shaped, so secret scanners stay quiet; matches the 50-100 char rule
const NONE = { saved: false, last4: null, savedAt: null, guildId: null };
const SAVED = { saved: true, last4: 'wxyz', savedAt: '2026-12-08T15:00:00.000Z', guildId: '123456789012345678' };

// CRA runs with resetMocks: every mock's implementation is wiped before each test, so set the owner in beforeEach.
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let container: HTMLDivElement, root: Root;
beforeEach(() => { mockOwner.mockReturnValue(true); });
async function mount(): Promise<void> {
  container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container);
  await act(async () => { root.render(<DiscordOfficeBotPage />); });
}
const q = (sel: string) => container.querySelector(sel) as HTMLInputElement | HTMLButtonElement | null;
function type(el: HTMLInputElement, value: string): void {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  setter.call(el, value); el.dispatchEvent(new Event('input', { bubbles: true }));
}
afterEach(() => { act(() => root.unmount()); container.remove(); });

it('a non-owner sees only a note and no request is made', async () => {
  mockOwner.mockReturnValue(false);
  await mount();
  expect(container.textContent).toContain('This page is for the owner.');
  expect(get).not.toHaveBeenCalled();
});

it('nothing saved: the password field is empty, Test and Clear are disabled', async () => {
  get.mockResolvedValueOnce({ data: NONE });
  await mount();
  expect(q('[data-testid="bot-none"]')).not.toBeNull();
  const field = q('#bot-secret') as HTMLInputElement;
  expect(field.type).toBe('password'); expect(field.value).toBe('');
  const buttons = [...container.querySelectorAll('button')];
  expect(buttons.find((b) => b.textContent === 'Test connection')!.disabled).toBe(true);
  expect(buttons.find((b) => b.textContent === 'Clear')!.disabled).toBe(true);
});

it('save sends botSecret (never token), then empties the field and shows only the last 4', async () => {
  get.mockResolvedValueOnce({ data: NONE }); put.mockResolvedValueOnce({ data: SAVED });
  await mount();
  await act(async () => { type(q('#bot-secret') as HTMLInputElement, TOKEN); type(q('#bot-guild') as HTMLInputElement, SAVED.guildId); });
  await act(async () => { (container.querySelector('form') as HTMLFormElement).dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
  expect(put).toHaveBeenCalledWith('/api/admin/discord-office-bot', { botSecret: TOKEN, guildId: SAVED.guildId });
  expect(Object.keys(put.mock.calls[0][1])).not.toContain('token');
  expect((q('#bot-secret') as HTMLInputElement).value).toBe('');
  expect(q('[data-testid="bot-saved"]')!.textContent).toContain('····wxyz');
  expect(container.innerHTML).not.toContain(TOKEN);
});

it('test shows the connection; a refusal shows the server reason; clear empties the status', async () => {
  get.mockResolvedValueOnce({ data: SAVED });
  await mount();
  const btn = (t: string) => [...container.querySelectorAll('button')].find((b) => b.textContent === t)!;
  post.mockResolvedValueOnce({ data: { ok: true, botName: 'OfficeBot', guildName: 'Colaberry' } });
  await act(async () => { btn('Test connection').click(); });
  expect(container.querySelector('[role="status"]')!.textContent).toBe('Connected: OfficeBot is in Colaberry.');
  post.mockRejectedValueOnce({ response: { data: { error: 'The bot token was refused.' } } });
  await act(async () => { btn('Test connection').click(); });
  expect(container.querySelector('[role="status"]')!.textContent).toBe('The bot token was refused.');
  del.mockResolvedValueOnce({ data: NONE });
  await act(async () => { btn('Clear').click(); });
  expect(q('[data-testid="bot-none"]')).not.toBeNull();
});

describe('WC3.1b: the gateway state on the form', () => {
  it('a refused token (failed_auth, 4004) says so and asks for a new token', async () => {
    get.mockResolvedValueOnce({ data: { ...SAVED, gateway: { state: 'failed_auth', closeCode: 4004 } } });
    await mount();
    const line = container.querySelector('[data-testid="bot-gateway"]')!;
    expect(line.className).toContain('alert-danger');
    expect(line.textContent).toContain('Discord refused the bot token (close code 4004)');
    expect(line.textContent).toContain('Paste a new token and save');
  });
  it('failed_config (4014) points at the intents; live and breaker_open have their own lines; dormant says nothing', () => {
    expect(gatewayLine({ state: 'failed_config', closeCode: 4014 })!.text).toContain("Discord refused the bot's settings (close code 4014)");
    expect(gatewayLine({ state: 'failed_auth', closeCode: 4011 })!.text).toContain("refused the bot's connection (close code 4011)");
    expect(gatewayLine({ state: 'live', closeCode: null })).toEqual({ kind: 'success', text: 'Live: the office shows who is in each room.' });
    expect(gatewayLine({ state: 'breaker_open', closeCode: null })!.kind).toBe('warning');
    expect(gatewayLine({ state: 'dormant', closeCode: null })).toBeNull();
    expect(gatewayLine(undefined)).toBeNull();
  });
  it('"Check status" reads the state again (after a save restarts the gateway)', async () => {
    get.mockResolvedValueOnce({ data: { ...SAVED, gateway: { state: 'failed_auth', closeCode: 4004 } } })
      .mockResolvedValueOnce({ data: { ...SAVED, gateway: { state: 'live', closeCode: null } } });
    await mount();
    const check = [...container.querySelectorAll('button')].find((b) => b.textContent === 'Check status')!;
    await act(async () => { check.click(); });
    expect(get).toHaveBeenCalledTimes(2);
    expect(container.querySelector('[data-testid="bot-gateway"]')!.textContent).toContain('Live');
  });
  it('nothing saved: no gateway line and no Check status', async () => {
    get.mockResolvedValueOnce({ data: { ...NONE, gateway: { state: 'dormant', closeCode: null } } });
    await mount();
    expect(container.querySelector('[data-testid="bot-gateway"]')).toBeNull();
    expect([...container.querySelectorAll('button')].some((b) => b.textContent === 'Check status')).toBe(false);
  });
});

describe('WC3.3-a: the optional intern role id', () => {
  const ROLE = '345678901234567890';
  const submit = async () => { await act(async () => { (container.querySelector('form') as HTMLFormElement).dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); }); };
  it('is prefilled from the status and sent with the save', async () => {
    get.mockResolvedValueOnce({ data: { ...SAVED, internRoleId: ROLE } }); put.mockResolvedValueOnce({ data: { ...SAVED, internRoleId: ROLE } });
    await mount();
    expect((q('#bot-intern-role') as HTMLInputElement).value).toBe(ROLE);
    await act(async () => { type(q('#bot-secret') as HTMLInputElement, TOKEN); });
    await submit();
    expect(put).toHaveBeenCalledWith('/api/admin/discord-office-bot', { botSecret: TOKEN, guildId: SAVED.guildId, internRoleId: ROLE });
  });
  it('left empty, the save carries no internRoleId field at all', async () => {
    get.mockResolvedValueOnce({ data: NONE }); put.mockResolvedValueOnce({ data: SAVED });
    await mount();
    await act(async () => { type(q('#bot-secret') as HTMLInputElement, TOKEN); type(q('#bot-guild') as HTMLInputElement, SAVED.guildId); type(q('#bot-intern-role') as HTMLInputElement, '   '); });
    await submit();
    expect(put.mock.calls[0][1]).toEqual({ botSecret: TOKEN, guildId: SAVED.guildId });
  });
  it('the field is labelled and described for screen readers', async () => {
    get.mockResolvedValueOnce({ data: NONE });
    await mount();
    expect(container.querySelector('label[for="bot-intern-role"]')!.textContent).toContain('Intern role id');
    expect(q('#bot-intern-role')!.getAttribute('aria-describedby')).toBe('bot-intern-role-help');
  });
});
