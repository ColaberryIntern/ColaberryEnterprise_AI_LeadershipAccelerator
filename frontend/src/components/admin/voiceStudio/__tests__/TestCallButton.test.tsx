import React from 'react';
import { createRoot, Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';
import axe from 'axe-core';
import TestCallButton from '../TestCallButton';
import type { AgentVersion } from '../../../../services/voiceStudioApi';

// Same style as NewAgentForm.test.tsx: createRoot + act, only the network call is faked.
const mockStart = jest.fn();
jest.mock('../../../../services/voiceStudioApi', () => ({
  ...jest.requireActual('../../../../services/voiceStudioApi'),
  startTestCall: (...a: unknown[]) => mockStart(...a),
}));

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root; let host: HTMLDivElement;
beforeEach(() => { host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host); mockStart.mockReset(); });
afterEach(() => { act(() => root.unmount()); host.remove(); });

const version = (over: Partial<AgentVersion> = {}): AgentVersion => ({
  id: '11111111-1111-4111-8111-111111111111', profile_id: 'p1', version: 3, content_hash: 'a'.repeat(64), author: 'a1', approved_by: null, approved_at: null,
  status: 'draft', created_at: '2026-11-29T00:00:00Z', prompt: 'You follow up.', first_message: 'Hi there.', disclosure: "This is Colaberry's AI assistant. I'm an AI, not a person.",
  kb_refs: [], tool_permissions: [], engine: 'openai_realtime', engine_config: {}, voice_id: null, language: 'en-US',
  safety_policy: { bookingRequiresHumanApproval: true, maxToolCallsPerCall: 5 }, max_call_seconds: 600, ...over,
});
const buttons = () => Array.from(host.querySelectorAll('button'));
const click = async (label: RegExp) => { const b = buttons().find((x) => label.test(x.textContent ?? '')); if (!b) throw new Error(`no button ${label}`); await act(async () => { b.click(); }); };
const status = () => host.querySelector('[role="status"]')!.textContent;

describe('TestCallButton (AB1.3)', () => {
  it('dials only after the second click, with this version and its own engine', async () => {
    act(() => root.render(<TestCallButton version={version()} />));
    await click(/^Test call$/);
    expect(mockStart).not.toHaveBeenCalled(); // the first click only asks
    await click(/Cancel/);
    await click(/^Test call$/);
    mockStart.mockResolvedValueOnce({ callId: 'c1' });
    await click(/Call the test phone/);
    expect(mockStart).toHaveBeenCalledTimes(1);
    expect(mockStart).toHaveBeenCalledWith(expect.stringMatching(/^lab-v3-/), 'openai_realtime', '11111111-1111-4111-8111-111111111111');
    expect(status()).toContain('Calling the test phone with v3');
  });

  it('a refusal is explained in plain words: version reason first, a bare 404 means test calls are off', async () => {
    act(() => root.render(<TestCallButton version={version({ engine: 'conversation_relay' })} />));
    mockStart.mockRejectedValueOnce({ isAxiosError: true, response: { status: 409, data: { error: 'TestRefused', reason: 'version_content_invalid' } } });
    await click(/^Test call$/); await click(/Call the test phone/);
    expect(status()).toContain('does not pass the current checks');
    mockStart.mockRejectedValueOnce({ isAxiosError: true, response: { status: 404, data: { error: 'TestRefused', reason: 'version_not_found' } } });
    await click(/^Test call$/); await click(/Call the test phone/);
    expect(status()).toContain('no longer exists');
    mockStart.mockRejectedValueOnce({ isAxiosError: true, response: { status: 404 } });
    await click(/^Test call$/); await click(/Call the test phone/);
    expect(status()).toContain('switched off');
  });

  it('a retired version has no test call, and the button passes axe', async () => {
    act(() => root.render(<TestCallButton version={version({ status: 'retired' })} />));
    expect(buttons()).toHaveLength(0);
    act(() => root.render(<TestCallButton version={version()} />));
    const r = await axe.run(host);
    expect(r.violations).toEqual([]);
  });
});
