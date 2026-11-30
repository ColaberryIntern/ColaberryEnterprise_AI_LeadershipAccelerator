import React from 'react';
import { createRoot, Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';
import axe from 'axe-core';
import LiveCallsPanel from '../LiveCallsPanel';
import CallToolsAndTranscript from '../CallToolsAndTranscript';
import type { CallDetail } from '../../../../services/voiceStudioApi';

const mockApi = { listLiveCalls: jest.fn(), hangUpCall: jest.fn(), getTranscript: jest.fn() };
jest.mock('../../../../services/voiceStudioApi', () => ({
  ...jest.requireActual('../../../../services/voiceStudioApi'),
  listLiveCalls: (...a: unknown[]) => mockApi.listLiveCalls(...a),
  hangUpCall: (...a: unknown[]) => mockApi.hangUpCall(...a),
  getTranscript: (...a: unknown[]) => mockApi.getTranscript(...a),
}));
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root; let host: HTMLDivElement;
beforeEach(() => { host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host); Object.values(mockApi).forEach((m) => m.mockReset()); });
afterEach(() => { act(() => root.unmount()); host.remove(); });
const settle = async () => { for (let i = 0; i < 5; i += 1) await act(async () => { await Promise.resolve(); }); };
const button = (label: string) => Array.from(host.querySelectorAll('button')).find((b) => (b.textContent ?? '').trim() === label) as HTMLButtonElement | undefined;
const click = async (label: string) => { await act(async () => { button(label)!.click(); }); await settle(); };
const text = (sel: string) => host.querySelector(sel)?.textContent ?? '';

const LIVE = { id: 'c1', engine: 'conversation_relay', direction: 'outbound', state: 'session_active', purpose: 'interest', test_mode: false, created_at: 't', answered_at: 't' };

describe('LiveCallsPanel (AB2.3)', () => {
  it('ends a call only after the second click, then reloads', async () => {
    mockApi.listLiveCalls.mockResolvedValueOnce([LIVE]).mockResolvedValueOnce([]);
    mockApi.hangUpCall.mockResolvedValueOnce(undefined);
    await act(async () => { root.render(<LiveCallsPanel />); }); await settle();
    expect(text('[data-testid="live-calls"]')).toContain('session active');
    await click('Hang up');
    expect(mockApi.hangUpCall).not.toHaveBeenCalled();
    await click('End this call now');
    expect(mockApi.hangUpCall).toHaveBeenCalledWith('c1');
    expect(text('[data-testid="live-msg"]')).toBe('The call was ended.');
    expect(text('[data-testid="live-none"]')).toContain('No calls in progress');
  });

  it('a call not dialed yet has no Hang up button', async () => {
    mockApi.listLiveCalls.mockResolvedValue([{ ...LIVE, state: 'dispatching' }]);
    await act(async () => { root.render(<LiveCallsPanel />); }); await settle();
    expect(button('Hang up')).toBeUndefined();
    expect(text('[data-testid="live-calls"]')).toContain('not dialed yet');
  });

  it('explains a refusal in plain words', async () => {
    mockApi.listLiveCalls.mockResolvedValue([LIVE]);
    mockApi.hangUpCall.mockRejectedValueOnce({ response: { status: 409, data: { error: 'NotHangable', reason: 'already_ended' } } });
    await act(async () => { root.render(<LiveCallsPanel />); }); await settle();
    await click('Hang up'); await click('End this call now');
    expect(text('[data-testid="live-msg"]')).toBe('Not ended: it has already ended.');
    mockApi.hangUpCall.mockRejectedValueOnce({ response: { status: 403, data: {} } });
    await click('Hang up'); await click('End this call now');
    expect(text('[data-testid="live-msg"]')).toContain('needs a full administrator');
  });
});

const DETAIL = (tools: CallDetail['tools']): CallDetail => ({
  call: { id: 'c9', engine: 'conversation_relay', direction: 'outbound', state: 'completed', purpose: 'interest', test_mode: false, human_answered: true, duration_seconds: 40, cost_usd: null, error_class: null, created_at: 't', provider_call_id_masked: null, consent_ref: 'x' },
  turns: [], usage: [], reconciliation: { logged: true, logStatus: 'sent', transcriptState: 'present' }, timeline: [], tools,
});

describe('CallToolsAndTranscript (AB2.3)', () => {
  it('lists each tool run with decision, status and time taken', async () => {
    await act(async () => { root.render(<CallToolsAndTranscript detail={DETAIL([{ tool_name: 'next_open_strategy_slots', auth_decision: 'allowed', status: 'succeeded', started_at: '2026-12-01T10:00:00Z', ended_at: '2026-12-01T10:00:01.5Z' }])} />); });
    expect(text('[data-testid="tool-runs"] tbody')).toBe('next open strategy slotsallowedsucceeded1.5 s');
  });

  it('the transcript is not loaded until asked, then shows the redacted text', async () => {
    mockApi.getTranscript.mockResolvedValueOnce({ available: true, text: 'Caller: call me at <phone>.' });
    await act(async () => { root.render(<CallToolsAndTranscript detail={DETAIL([])} />); });
    expect(mockApi.getTranscript).not.toHaveBeenCalled();
    expect(text('[data-testid="tools-none"]')).toContain('No tools');
    await click('Show transcript (this view is logged)');
    expect(mockApi.getTranscript).toHaveBeenCalledWith('c9');
    expect(text('[data-testid="transcript"]')).toBe('Caller: call me at <phone>.');
  });

  it('no transcript, a scoped admin, and a failure are each explained', async () => {
    await act(async () => { root.render(<CallToolsAndTranscript detail={DETAIL([])} />); });
    mockApi.getTranscript.mockResolvedValueOnce({ available: false, reason: 'test_or_unlogged_call' });
    await click('Show transcript (this view is logged)');
    expect(text('[data-testid="transcript-note"]')).toContain('test calls keep none');
    mockApi.getTranscript.mockRejectedValueOnce({ response: { status: 403 } });
    await click('Show transcript (this view is logged)');
    expect(text('[data-testid="transcript-note"]')).toContain('needs a full administrator');
    mockApi.getTranscript.mockRejectedValueOnce({ response: { status: 500 } });
    await click('Show transcript (this view is logged)');
    expect(text('[data-testid="transcript-note"]')).toContain('no view was logged');
  });

  it('both pass axe', async () => {
    mockApi.listLiveCalls.mockResolvedValue([LIVE]);
    await act(async () => { root.render(<><LiveCallsPanel /><CallToolsAndTranscript detail={DETAIL([{ tool_name: 'x', auth_decision: 'allowed', status: 'succeeded', started_at: 't', ended_at: null }])} /></>); }); await settle();
    expect((await axe.run(host)).violations).toEqual([]);
  });
});
