import React from 'react';
import { createRoot, Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';
import axe from 'axe-core';
import CloneAgentForm from '../CloneAgentForm';

// Same style as NewAgentForm.test.tsx: createRoot + act, only the network call is faked.
const mockClone = jest.fn();
jest.mock('../../../../services/voiceStudioApi', () => ({
  ...jest.requireActual('../../../../services/voiceStudioApi'),
  cloneAgent: (...a: unknown[]) => mockClone(...a),
}));

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root; let host: HTMLDivElement;
beforeEach(() => { host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host); mockClone.mockReset(); });
afterEach(() => { act(() => root.unmount()); host.remove(); });

const source = { id: 'p-src', name: 'Edu: Cory - Outbound', brand_slug: 'colaberry', agent_key: 'edu-cory-outbound', direction: 'outbound', status: 'active', active_version_id: 'v1', updated_at: '' };
const $ = <T extends Element>(sel: string) => host.querySelector(sel) as T;
const type = (el: HTMLInputElement, value: string) => {
  const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value')!.set!;
  act(() => { setter.call(el, value); el.dispatchEvent(new Event('input', { bubbles: true })); });
};
const render = () => { const onCloned = jest.fn(); act(() => root.render(<CloneAgentForm source={source} onCloned={onCloned} onCancel={jest.fn()} />)); return onCloned; };
const submit = async () => { await act(async () => { $<HTMLFormElement>('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); }); };

describe('CloneAgentForm (AB1.4)', () => {
  it('suggests a new name and key, sends them for THIS source, and hands back the new agent', async () => {
    const onCloned = render();
    expect($<HTMLInputElement>('#ca-name').value).toBe('Edu: Cory - Outbound copy');
    expect($<HTMLInputElement>('#ca-key').value).toBe('edu-cory-outbound-copy');
    type($('#ca-name'), 'Cory Spanish');
    expect($<HTMLInputElement>('#ca-key').value).toBe('cory-spanish');
    mockClone.mockResolvedValueOnce({ profile: { id: 'p-new' }, created: true });
    await submit();
    expect(mockClone).toHaveBeenCalledWith('p-src', { name: 'Cory Spanish', agentKey: 'cory-spanish' });
    expect(onCloned).toHaveBeenCalledWith('p-new');
  });

  it('explains a taken key, nothing to copy, and a scoped admin in plain words', async () => {
    const onCloned = render();
    for (const [err, text] of [
      [{ isAxiosError: true, response: { status: 409, data: { error: 'AgentKeyTaken' } } }, 'already belongs to another agent'],
      [{ isAxiosError: true, response: { status: 409, data: { error: 'NothingToClone' } } }, 'no version to copy'],
      [{ isAxiosError: true, response: { status: 403, data: {} } }, 'needs a full administrator'],
    ] as const) {
      mockClone.mockRejectedValueOnce(err);
      await submit(); // eslint-disable-line no-await-in-loop
      expect($('[role="alert"]').textContent).toContain(text);
    }
    expect(onCloned).not.toHaveBeenCalled();
  });

  it('passes axe', async () => {
    render();
    expect((await axe.run(host)).violations).toEqual([]);
  });
});
