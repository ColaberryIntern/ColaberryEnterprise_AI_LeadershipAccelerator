import React from 'react';
import { createRoot, Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';
import axe from 'axe-core';
import NumbersPanel from '../NumbersPanel';
import type { AgentCard, NumberRow } from '../../../../services/voiceStudioApi';

// Same style as the other voiceStudio tests: createRoot + act, only the network calls are faked.
const mockApi = { registerNumber: jest.fn(), assignNumber: jest.fn(), setNumberInbound: jest.fn() };
jest.mock('../../../../services/voiceStudioApi', () => ({
  ...jest.requireActual('../../../../services/voiceStudioApi'),
  registerNumber: (...a: unknown[]) => mockApi.registerNumber(...a),
  assignNumber: (...a: unknown[]) => mockApi.assignNumber(...a),
  setNumberInbound: (...a: unknown[]) => mockApi.setNumberInbound(...a),
}));
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const LINE: NumberRow = { id: 'n1', provider: 'twilio', provider_number_id: 'PN1', number_ref: 'test-line', ownership: 'owned', status: 'active', capabilities: { voice: true }, routing_policy: {}, brand_slug: null, verified_caller_id: false, test_line: true, assigned_profile_id: null, assigned_agent: null };
const CORY_LINE: NumberRow = { ...LINE, id: 'n2', number_ref: 'cory-line', test_line: false };
const agent = (id: string, name: string, direction: string, published: boolean): AgentCard => ({
  profile: { id, name, brand_slug: 'colaberry', agent_key: id, direction, status: 'active', active_version_id: published ? `v-${id}` : null, updated_at: '' },
  versions: { total: 1, drafts: 0, approved: 0 }, active: published ? { id: `v-${id}`, version: 2, engine: 'conversation_relay', language: 'en-US', content_hash: 'h', approved_by: 'x', approved_at: null } : null,
});
const AGENTS = [agent('p-in', 'Admissions inbound', 'inbound', true), agent('p-out', 'Cory outbound', 'outbound', true), agent('p-both', 'Both ways', 'both', false)];

let root: Root; let host: HTMLDivElement; let onChanged: jest.Mock;
beforeEach(() => { host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host); onChanged = jest.fn(); Object.values(mockApi).forEach((m) => m.mockReset()); });
afterEach(() => { act(() => root.unmount()); host.remove(); });

const render = (numbers: NumberRow[] = [LINE], agents: AgentCard[] | null = AGENTS) => act(() => root.render(<NumbersPanel numbers={numbers} agents={agents} onChanged={onChanged} />));
const $ = <T extends Element>(sel: string) => host.querySelector(sel) as T;
const button = (label: string) => Array.from(host.querySelectorAll('button')).find((b) => (b.textContent ?? '').trim() === label) as HTMLButtonElement | undefined;
const click = async (label: string) => { await act(async () => { button(label)!.click(); }); };
const type = (el: HTMLInputElement, value: string) => { const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!; act(() => { set.call(el, value); el.dispatchEvent(new Event('input', { bubbles: true })); }); };
const pick = (el: HTMLSelectElement, value: string) => act(() => { el.value = value; el.dispatchEvent(new Event('change', { bubbles: true })); });
const msg = () => $('[data-testid="number-msg"]')?.textContent ?? '';

describe('NumbersPanel (AB2.2)', () => {
  it('register sends the SID and reference and shows only the last 4 digits back', async () => {
    render([]);
    type($('#nr-sid'), 'PN' + 'a'.repeat(32));
    type($('#nr-ref'), 'admissions-test');
    mockApi.registerNumber.mockResolvedValueOnce({ number: { id: 'n9', numberRef: 'admissions-test', last4: '***0123' }, created: true });
    await act(async () => { $<HTMLFormElement>('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
    expect(mockApi.registerNumber).toHaveBeenCalledWith('PN' + 'a'.repeat(32), 'admissions-test');
    expect(msg()).toBe('Registered admissions-test (***0123) as a Test Lab line. Nothing changed at Twilio.');
    expect(onChanged).toHaveBeenCalled();
    expect(host.textContent).not.toMatch(/\+?1?\d{10}/);
  });

  it('a refused register is explained in plain words', async () => {
    render([]);
    type($('#nr-sid'), 'PN' + 'a'.repeat(32)); type($('#nr-ref'), 'x-line');
    mockApi.registerNumber.mockRejectedValueOnce({ response: { status: 409, data: { error: 'NumberRefused', reason: 'held_by_another_tenant' } } });
    await act(async () => { $<HTMLFormElement>('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
    expect(msg()).toContain('already belongs to another line');
  });

  it('the agent choice offers only agents that can answer calls, and says which have nothing published', async () => {
    render();
    const options = Array.from($<HTMLSelectElement>('#na-n1').options).map((o) => o.textContent);
    expect(options).toEqual(['None (test profile)', 'Admissions inbound (v2 published)', 'Both ways (nothing published: uses the test profile)']);
    expect(button('Save agent')!.disabled).toBe(true); // nothing changed yet
    pick($('#na-n1'), 'p-in');
    mockApi.assignNumber.mockResolvedValueOnce(undefined);
    await click('Save agent');
    expect(mockApi.assignNumber).toHaveBeenCalledWith('n1', 'p-in');
    expect(msg()).toContain('now answers with Admissions inbound (its published version)');
  });

  it('turning inbound on needs the exact typed phrase; off does not', async () => {
    render();
    await click('Turn inbound on');
    expect(mockApi.setNumberInbound).not.toHaveBeenCalled();
    type($('#ni-n1'), 'answer calls to test-line');
    expect(button('Turn on')!.disabled).toBe(true);
    type($('#ni-n1'), 'ANSWER CALLS TO test-line');
    mockApi.setNumberInbound.mockResolvedValueOnce(undefined);
    await click('Turn on');
    expect(mockApi.setNumberInbound).toHaveBeenCalledWith('n1', true, 'ANSWER CALLS TO test-line', { hours: undefined, fallback: undefined });
    expect(msg()).toContain('only once the line points at us at Twilio');
    render([{ ...LINE, routing_policy: { inbound: { enabled: true, hours: 'business', fallback: 'human_line' } } }]);
    mockApi.setNumberInbound.mockResolvedValueOnce(undefined);
    await click('Turn inbound off');
    // the hours and fallback already set are kept, not reset to the defaults
    expect(mockApi.setNumberInbound).toHaveBeenLastCalledWith('n1', false, undefined, { hours: 'business', fallback: 'human_line' });
  });

  it('a line that is not a Test Lab line shows no controls; a failed agent list disables the choice', async () => {
    render([CORY_LINE]);
    expect(host.querySelector('#na-n2')).toBeNull();
    expect(button('Turn inbound on')).toBeUndefined();
    render([LINE], null);
    expect($<HTMLSelectElement>('#na-n1').disabled).toBe(true);
  });

  it('passes axe', async () => {
    render();
    await click('Turn inbound on');
    expect((await axe.run(host)).violations).toEqual([]);
  });
});
