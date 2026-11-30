import React from 'react';
import { createRoot, Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';
import axe from 'axe-core';
import BrowserCallButton, { type SdkCall, type SdkLoader } from '../BrowserCallButton';
import type { AgentVersion } from '../../../../services/voiceStudioApi';

const mockApi = { startBrowserTest: jest.fn(), cancelBrowserTest: jest.fn() };
jest.mock('../../../../services/voiceStudioApi', () => ({
  ...jest.requireActual('../../../../services/voiceStudioApi'),
  startBrowserTest: (...a: unknown[]) => mockApi.startBrowserTest(...a),
  cancelBrowserTest: (...a: unknown[]) => mockApi.cancelBrowserTest(...a),
}));
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const V = { id: 'v-1', version: 3, status: 'draft', engine: 'conversation_relay' } as unknown as AgentVersion;
const STARTED = { callId: 'c-1', attempt: 1, maxSeconds: 5, token: 'h.p.s', tokenExpiresAt: '', ref: 'ref-1' };

/** A fake Twilio Voice SDK: records what the component asks for and lets the test fire call events. */
function fakeSdk(o: { connectFails?: unknown } = {}) {
  const handlers: Record<string, (e?: unknown) => void> = {};
  const call: SdkCall & { muted?: boolean; disconnected: number } = {
    disconnected: 0,
    on: (ev, fn) => { handlers[ev] = fn; },
    mute: (m) => { call.muted = m; },
    disconnect: () => { call.disconnected += 1; handlers.disconnect?.(); },
  };
  const seen: { token?: string; params?: Record<string, string>; destroyed: number } = { destroyed: 0 };
  const loader: SdkLoader = async () => ({
    Device: class {
      constructor(token: string) { seen.token = token; }
      async connect(x: { params: Record<string, string> }) { if (o.connectFails) throw o.connectFails; seen.params = x.params; return call; }
      destroy() { seen.destroyed += 1; }
    },
  });
  return { loader, call, handlers, seen };
}

let root: Root; let host: HTMLDivElement;
beforeEach(() => { host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host); Object.values(mockApi).forEach((m) => m.mockReset()); mockApi.cancelBrowserTest.mockResolvedValue(undefined); });
afterEach(() => { act(() => root.unmount()); host.remove(); jest.useRealTimers(); });
const settle = async () => { for (let i = 0; i < 6; i += 1) await act(async () => { await Promise.resolve(); }); };
const btn = (label: string) => Array.from(host.querySelectorAll('button')).find((b) => b.textContent === label) as HTMLButtonElement;
const status = () => host.querySelector('[role="status"]')?.textContent ?? '';
const render = async (loader: SdkLoader, v = V) => { await act(async () => { root.render(<BrowserCallButton version={v} loadSdk={loader} />); }); };

describe('BrowserCallButton (AB3.4)', () => {
  it('starts a browser test for this version, connects with the single-use reference, and talks', async () => {
    mockApi.startBrowserTest.mockResolvedValue(STARTED);
    const sdk = fakeSdk();
    await render(sdk.loader);
    await act(async () => { btn('Talk in browser').click(); }); await settle();
    expect(mockApi.startBrowserTest).toHaveBeenCalledWith(expect.stringMatching(/^web-v3-/), 'conversation_relay', 'v-1');
    expect(sdk.seen).toMatchObject({ token: 'h.p.s', params: { ref: 'ref-1' } });
    act(() => { sdk.handlers.accept(); });
    expect(status()).toContain('Talking to v3');
    expect(btn('Hang up')).toBeTruthy();
  });

  it('mutes, unmutes and hangs up; hanging up ends and releases the device', async () => {
    mockApi.startBrowserTest.mockResolvedValue(STARTED);
    const sdk = fakeSdk();
    await render(sdk.loader);
    await act(async () => { btn('Talk in browser').click(); }); await settle();
    act(() => { sdk.handlers.accept(); });
    act(() => { btn('Mute').click(); });
    expect(sdk.call.muted).toBe(true);
    expect(btn('Unmute').getAttribute('aria-pressed')).toBe('true');
    act(() => { btn('Unmute').click(); });
    expect(sdk.call.muted).toBe(false);
    act(() => { btn('Hang up').click(); });
    expect(status()).toContain('Call ended. It is recorded as a test call.');
    expect(sdk.seen.destroyed).toBe(1);
    expect(btn('Talk in browser')).toBeTruthy();
  });

  it('ends the call itself at the time limit', async () => {
    jest.useFakeTimers();
    mockApi.startBrowserTest.mockResolvedValue(STARTED);
    const sdk = fakeSdk();
    await render(sdk.loader);
    await act(async () => { btn('Talk in browser').click(); }); await settle();
    act(() => { sdk.handlers.accept(); });
    act(() => { jest.advanceTimersByTime(6_000); });
    expect(sdk.call.disconnected).toBeGreaterThanOrEqual(1);
    expect(status()).toMatch(/Time limit reached|Call ended/);
  });

  it('a refused microphone never connects, and the test slot is released', async () => {
    mockApi.startBrowserTest.mockResolvedValue(STARTED);
    const sdk = fakeSdk({ connectFails: Object.assign(new Error('denied'), { name: 'NotAllowedError' }) });
    await render(sdk.loader);
    await act(async () => { btn('Talk in browser').click(); }); await settle();
    expect(mockApi.cancelBrowserTest).toHaveBeenCalledWith('c-1');
    expect(status()).toContain('not allowed to use the microphone');
  });

  it('a call the server hangs up before it connects releases the slot; a finished call does not', async () => {
    mockApi.startBrowserTest.mockResolvedValue(STARTED);
    const sdk = fakeSdk();
    await render(sdk.loader);
    await act(async () => { btn('Talk in browser').click(); }); await settle();
    act(() => { sdk.handlers.disconnect(); });
    expect(mockApi.cancelBrowserTest).toHaveBeenCalledWith('c-1');
    expect(status()).toContain('ended before it connected');
    mockApi.cancelBrowserTest.mockClear();
    const live = fakeSdk();
    await render(live.loader);
    await act(async () => { btn('Talk in browser').click(); }); await settle();
    act(() => { live.handlers.accept(); });
    act(() => { live.handlers.disconnect(); });
    expect(mockApi.cancelBrowserTest).not.toHaveBeenCalled();
  });

  it('explains a server refusal and never loads the SDK for it', async () => {
    const loader = jest.fn(fakeSdk().loader);
    mockApi.startBrowserTest.mockRejectedValue({ response: { status: 409, data: { reason: 'another_test_in_flight' } } });
    await render(loader);
    await act(async () => { btn('Talk in browser').click(); }); await settle();
    expect(status()).toContain('another test in flight');
    expect(loader).not.toHaveBeenCalled();
    mockApi.startBrowserTest.mockRejectedValue({ response: { status: 404 } });
    await act(async () => { btn('Talk in browser').click(); }); await settle();
    expect(status()).toContain('switched off');
  });

  it('is not offered for a retired version, and passes axe', async () => {
    await render(fakeSdk().loader, { ...V, status: 'retired' } as AgentVersion);
    expect(host.querySelector('button')).toBeNull();
    await render(fakeSdk().loader);
    expect((await axe.run(host)).violations).toEqual([]);
  });
});
