import React from 'react';
import { createRoot, Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';
import axe from 'axe-core';
import PostCallHooksPanel from '../PostCallHooksPanel';
import { parseVars } from '../VersionEditor';

const mockApi = { listHooks: jest.fn(), createHook: jest.fn(), setHookStatus: jest.fn(), requeueDelivery: jest.fn() };
jest.mock('../../../../services/voiceStudioApi', () => ({
  ...jest.requireActual('../../../../services/voiceStudioApi'),
  listHooks: (...a: unknown[]) => mockApi.listHooks(...a),
  createHook: (...a: unknown[]) => mockApi.createHook(...a),
  setHookStatus: (...a: unknown[]) => mockApi.setHookStatus(...a),
  requeueDelivery: (...a: unknown[]) => mockApi.requeueDelivery(...a),
}));
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root; let host: HTMLDivElement;
beforeEach(() => { host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host); Object.values(mockApi).forEach((m) => m.mockReset()); });
afterEach(() => { act(() => root.unmount()); host.remove(); });
const settle = async () => { for (let i = 0; i < 6; i += 1) await act(async () => { await Promise.resolve(); }); };
const $ = <T extends Element>(s: string) => host.querySelector(s) as T;
const text = (s: string) => host.querySelector(s)?.textContent ?? '';
const HOOK = { id: 'h1', endpoint_url: 'https://crm.example.com/voice/ended', include_transcript: true, status: 'active' };
const DEAD = { id: 'd1', call_id: '97777777-7777-4777-8777-000000000003', endpoint_url: 'https://crm.example.com/voice/ended', status: 'dead', attempts: 5, last_error_class: 'UpstreamStatus', next_attempt_at: '', delivered_at: null };
const render = async () => { await act(async () => { root.render(<PostCallHooksPanel profileId="p1" />); }); await settle(); };

describe('PostCallHooksPanel (AB3.3)', () => {
  it('adds a webhook (with the transcript opt-in) and shows its signing secret once', async () => {
    mockApi.listHooks.mockResolvedValue({ hooks: [], deliveries: [], allowlistSet: true });
    mockApi.createHook.mockResolvedValue({ id: 'h1', signingSecret: 'c'.repeat(64) });
    await render();
    act(() => { const el = $<HTMLInputElement>('#hk-url'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, 'https://crm.example.com/voice/ended'); el.dispatchEvent(new Event('input', { bubbles: true })); });
    act(() => { $<HTMLInputElement>('#hk-tx').click(); });
    await act(async () => { $<HTMLFormElement>('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); }); await settle();
    expect(mockApi.createHook).toHaveBeenCalledWith('p1', 'https://crm.example.com/voice/ended', true);
    expect(text('[data-testid="hook-secret"]')).toContain('c'.repeat(64));
  });

  it('shows hooks by host and failed deliveries with their error, and sends a dead one again', async () => {
    mockApi.listHooks.mockResolvedValue({ hooks: [HOOK], deliveries: [DEAD], allowlistSet: false });
    mockApi.requeueDelivery.mockResolvedValue(undefined);
    await render();
    expect(text('[data-testid="hooks"]')).toContain('crm.example.com, with transcript');
    expect(text('[data-testid="hooks"]')).not.toContain('/voice/ended');
    expect(text('[data-testid="deliveries"]')).toContain('failed (UpstreamStatus)');
    expect(text('[data-testid="hook-no-allowlist"]')).toContain('nothing can be sent');
    await act(async () => { (Array.from(host.querySelectorAll('button')).find((b) => b.textContent === 'Send again') as HTMLButtonElement).click(); }); await settle();
    expect(mockApi.requeueDelivery).toHaveBeenCalledWith('p1', 'd1');
    expect(text('[data-testid="hook-msg"]')).toBe('Queued to send again.');
  });

  it('a host off the allowlist is explained; passes axe', async () => {
    mockApi.listHooks.mockResolvedValue({ hooks: [HOOK], deliveries: [DEAD], allowlistSet: true });
    mockApi.createHook.mockRejectedValueOnce({ response: { status: 400, data: { error: 'EndpointNotAllowed' } } });
    await render();
    act(() => { const el = $<HTMLInputElement>('#hk-url'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, 'https://evil.example.net/x'); el.dispatchEvent(new Event('input', { bubbles: true })); });
    await act(async () => { $<HTMLFormElement>('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); }); await settle();
    expect(text('[data-testid="hook-msg"]')).toContain('not on the owner list');
    expect((await axe.run(host)).violations).toEqual([]);
  });
});

describe('call variables in the editor (AB3.3)', () => {
  it('parses "name = default" lines; refuses bad names, "prompt", duplicates and more than 10', () => {
    expect(parseVars('first_name = there\ncohort = January')).toEqual([{ name: 'first_name', default: 'there' }, { name: 'cohort', default: 'January' }]);
    expect(parseVars('')).toEqual([]);
    expect(parseVars('first_name =')).toEqual([{ name: 'first_name', default: '' }]);
    for (const bad of ['First Name = x', 'prompt = x', 'a = 1\na = 2', 'no equals sign', Array.from({ length: 11 }, (_, i) => `v_${'abcdefghijk'[i]} = x`).join('\n')]) expect(parseVars(bad)).toBeNull();
  });
});
