import React from 'react';
import { createRoot, Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';
import axe from 'axe-core';
import NewAgentForm from '../NewAgentForm';

// Same style as VoiceStudio.test.tsx: createRoot + act, only the network call is faked.
const mockCreate = jest.fn();
jest.mock('../../../../services/voiceStudioApi', () => ({
  ...jest.requireActual('../../../../services/voiceStudioApi'),
  createAgent: (...a: unknown[]) => mockCreate(...a),
}));

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root; let host: HTMLDivElement;
beforeEach(() => { host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host); mockCreate.mockReset(); });
afterEach(() => { act(() => root.unmount()); host.remove(); });

const type = (el: HTMLInputElement | HTMLTextAreaElement, value: string) => {
  const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value')!.set!;
  act(() => { setter.call(el, value); el.dispatchEvent(new Event('input', { bubbles: true })); });
};
const $ = <T extends Element>(sel: string) => host.querySelector(sel) as T;
const render = (onCreated = jest.fn(), onCancel = jest.fn()) => { act(() => root.render(<NewAgentForm onCreated={onCreated} onCancel={onCancel} />)); return { onCreated, onCancel }; };
const submit = async () => { await act(async () => { $<HTMLFormElement>('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); }); };

describe('NewAgentForm (AB1.1)', () => {
  it('suggests the agent key from the name, sends the fields, and hands back the new agent', async () => {
    const { onCreated } = render();
    type($('#na-name'), 'Admissions Follow-up!');
    expect($<HTMLInputElement>('#na-key').value).toBe('admissions-follow-up');
    type($('#na-prompt'), 'You follow up with people who asked about the program.');
    mockCreate.mockResolvedValueOnce({ profile: { id: 'p1' }, version: { id: 'v1' }, created: true });
    await submit();
    expect(mockCreate).toHaveBeenCalledWith(expect.objectContaining({ name: 'Admissions Follow-up!', agentKey: 'admissions-follow-up', brandSlug: 'colaberry', direction: 'outbound', engine: 'conversation_relay', firstMessage: undefined }));
    expect(onCreated).toHaveBeenCalledWith('p1');
  });

  it('a key already used by another agent, or a scoped admin, gets a plain explanation', async () => {
    render();
    type($('#na-name'), 'Admissions');
    type($('#na-prompt'), 'You follow up with people who asked about the program.');
    mockCreate.mockRejectedValueOnce({ isAxiosError: true, response: { status: 409, data: { error: 'AgentKeyTaken' } } });
    await submit();
    expect($('[role="alert"]').textContent).toMatch(/already belongs to another agent/);
    mockCreate.mockRejectedValueOnce({ isAxiosError: true, response: { status: 403, data: { error: 'Forbidden' } } });
    await submit();
    expect($('[role="alert"]').textContent).toMatch(/full administrator/);
  });

  it('says nobody is called until approved, published and routed; has no accessibility violations', async () => {
    render();
    expect(host.textContent).toMatch(/Nobody is called until a second person approves it/);
    const r = await axe.run(host);
    expect(r.violations.map((v) => v.id)).toEqual([]);
  });
});
