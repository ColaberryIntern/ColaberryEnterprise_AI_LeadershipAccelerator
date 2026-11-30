import React from 'react';
import { createRoot, Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';
import axe from 'axe-core';
import CustomToolsPanel from '../CustomToolsPanel';

const mockApi = { listCustomTools: jest.fn(), createCustomTool: jest.fn(), setCustomToolStatus: jest.fn() };
jest.mock('../../../../services/voiceStudioApi', () => ({
  ...jest.requireActual('../../../../services/voiceStudioApi'),
  listCustomTools: (...a: unknown[]) => mockApi.listCustomTools(...a),
  createCustomTool: (...a: unknown[]) => mockApi.createCustomTool(...a),
  setCustomToolStatus: (...a: unknown[]) => mockApi.setCustomToolStatus(...a),
}));
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root; let host: HTMLDivElement;
beforeEach(() => { host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host); Object.values(mockApi).forEach((m) => m.mockReset()); });
afterEach(() => { act(() => root.unmount()); host.remove(); });
const settle = async () => { for (let i = 0; i < 6; i += 1) await act(async () => { await Promise.resolve(); }); };
const $ = <T extends Element>(s: string) => host.querySelector(s) as T;
const text = (s: string) => host.querySelector(s)?.textContent ?? '';
const type = (el: HTMLInputElement | HTMLTextAreaElement, v: string) => { const set = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value')!.set!; act(() => { set.call(el, v); el.dispatchEvent(new Event('input', { bubbles: true })); }); };
const submit = async () => { await act(async () => { $<HTMLFormElement>('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); }); await settle(); };
const TOOL = { id: 't1', name: 'check_order', description: 'Look up an order status.', endpoint_url: 'https://hooks.example.com/order', timeout_ms: 5000, mode: 'read_only', status: 'active' };
const render = async () => { await act(async () => { root.render(<CustomToolsPanel profileId="p1" />); }); await settle(); };
const fill = (fields: string) => { type($('#ct-name'), 'check_order'); type($('#ct-url'), 'https://hooks.example.com/order'); type($('#ct-desc'), 'Look up an order status by id.'); type($('#ct-fields'), fields); };

describe('CustomToolsPanel (AB3.1)', () => {
  it('creates a tool from simple field lines and shows the signing secret once', async () => {
    mockApi.listCustomTools.mockResolvedValue({ tools: [], allowlistSet: true });
    mockApi.createCustomTool.mockResolvedValue({ id: 't1', signingSecret: 'a'.repeat(64) });
    await render();
    fill('order_id: string\nrush?: boolean');
    await submit();
    expect(mockApi.createCustomTool).toHaveBeenCalledWith('p1', expect.objectContaining({
      name: 'check_order', mode: 'read_only', timeoutMs: 5000,
      inputSchema: { type: 'object', properties: { order_id: { type: 'string' }, rush: { type: 'boolean' } }, required: ['order_id'] },
    }));
    expect(text('[data-testid="tool-secret"]')).toContain('a'.repeat(64));
  });

  it('a bad field line is caught before anything is sent; server refusals are explained', async () => {
    mockApi.listCustomTools.mockResolvedValue({ tools: [], allowlistSet: true });
    await render();
    fill('order id: text');
    await submit();
    expect(mockApi.createCustomTool).not.toHaveBeenCalled();
    expect(text('[data-testid="tool-msg"]')).toContain('one per line');
    fill('order_id: string');
    mockApi.createCustomTool.mockRejectedValueOnce({ response: { status: 400, data: { error: 'EndpointNotAllowed' } } });
    await submit();
    expect(text('[data-testid="tool-msg"]')).toContain('not on the owner list');
    expect(host.querySelector('[data-testid="tool-secret"]')).toBeNull();
  });

  it('lists tools by host only, says a "needs approval" tool never runs on a call, and toggles', async () => {
    mockApi.listCustomTools.mockResolvedValue({ tools: [TOOL, { ...TOOL, id: 't2', name: 'cancel_order', mode: 'approval_required' }], allowlistSet: false });
    mockApi.setCustomToolStatus.mockResolvedValue(undefined);
    await render();
    expect(text('[data-testid="custom-tools"]')).toContain('hooks.example.com');
    expect(text('[data-testid="custom-tools"]')).not.toContain('/order');
    expect(text('[data-testid="custom-tools"]')).toContain('never runs on a call');
    expect(text('[data-testid="tool-no-allowlist"]')).toContain('No webhook hosts are allowed');
    await act(async () => { (Array.from(host.querySelectorAll('button')).find((b) => b.textContent === 'Disable') as HTMLButtonElement).click(); }); await settle();
    expect(mockApi.setCustomToolStatus).toHaveBeenCalledWith('p1', 't1', 'disabled');
  });

  it('passes axe', async () => {
    mockApi.listCustomTools.mockResolvedValue({ tools: [TOOL], allowlistSet: true });
    await render();
    expect((await axe.run(host)).violations).toEqual([]);
  });
});
