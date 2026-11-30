import React from 'react';
import { createRoot, Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';
import axe from 'axe-core';
import VersionEditor from '../VersionEditor';
import type { AgentVersion } from '../../../../services/voiceStudioApi';

// AB1.2: the editor's call settings (engine, voice, language, longest call, knowledge) reach the saved draft.
const mockApi = { getCatalog: jest.fn(), saveDraft: jest.fn(), validateContent: jest.fn(), listKnowledgeSources: jest.fn() };
jest.mock('../../../../services/voiceStudioApi', () => ({
  ...jest.requireActual('../../../../services/voiceStudioApi'),
  getCatalog: (...a: unknown[]) => mockApi.getCatalog(...a),
  listKnowledgeSources: (...a: unknown[]) => mockApi.listKnowledgeSources(...a),
  saveDraft: (...a: unknown[]) => mockApi.saveDraft(...a),
  validateContent: (...a: unknown[]) => mockApi.validateContent(...a),
}));
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const BASE: AgentVersion = {
  id: 'v1', version: 1, status: 'draft', author: 'a', approved_by: null, content_hash: 'abcdef1234567890', created_at: '2026-11-29T00:00:00Z',
  prompt: 'You help people.', first_message: null, disclosure: "This is Colaberry's AI assistant. I'm an AI, not a person.", kb_refs: [], tool_permissions: [],
  engine: 'conversation_relay', engine_config: {}, voice_id: null, language: 'en-US', safety_policy: { bookingRequiresHumanApproval: true, maxToolCallsPerCall: 5 }, max_call_seconds: 600,
} as unknown as AgentVersion;
const CATALOG = [
  { engine: 'conversation_relay', id: 'UgBBYS2sOqTuMpoF3BR0', label: 'Mark', recommended: true, preview: 'test_call_only', source: 'x' },
  { engine: 'openai_realtime', id: 'cedar', label: 'Cedar', recommended: true, preview: 'tts_approximation', source: 'x' },
];

let root: Root; let host: HTMLDivElement;
beforeEach(() => { host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host); Object.values(mockApi).forEach((m) => m.mockReset()); mockApi.getCatalog.mockResolvedValue(CATALOG); mockApi.listKnowledgeSources.mockResolvedValue([{ source_key: 'policies', name: 'Policies', brand_slug: 'colaberry', entries: 1 }]); });
afterEach(() => { act(() => root.unmount()); host.remove(); });
const $ = <T extends Element>(sel: string) => host.querySelector(sel) as T;
const choose = (sel: string, value: string) => act(() => { const el = $<HTMLSelectElement>(sel); el.value = value; el.dispatchEvent(new Event('change', { bubbles: true })); });
const render = async () => { await act(async () => { root.render(<VersionEditor profileId="p1" base={BASE} active={null} onSaved={jest.fn()} />); }); };

describe('VersionEditor call settings (AB1.2)', () => {
  it('offers only the voices of the chosen engine; switching engine resets the voice', async () => {
    await render();
    const options = () => Array.from($<HTMLSelectElement>('#vs-voice').options).map((o) => o.value);
    expect(options()).toEqual(['', 'UgBBYS2sOqTuMpoF3BR0']);
    choose('#vs-voice', 'UgBBYS2sOqTuMpoF3BR0');
    choose('#vs-engine', 'openai_realtime');
    expect($<HTMLSelectElement>('#vs-voice').value).toBe('');
    expect(options()).toEqual(['', 'cedar']);
  });

  it('the chosen voice, language, longest call and knowledge source are saved in the draft', async () => {
    await render();
    choose('#vs-voice', 'UgBBYS2sOqTuMpoF3BR0');
    choose('#vs-lang', 'es-US');
    act(() => { const el = $<HTMLInputElement>('#vs-max'); const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!; set.call(el, '5'); el.dispatchEvent(new Event('input', { bubbles: true })); });
    act(() => { $<HTMLInputElement>('#vs-kb-admissions_knowledge').click(); });
    act(() => { $<HTMLInputElement>('#vs-kb-policies').click(); }); // AB3.2: a console source loaded from the server
    // AB2: the per-call lookup limit (clamped to 0-20); the other safety rules are kept as they were
    act(() => { const el = $<HTMLInputElement>('#vs-tools-max'); const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!; set.call(el, '99'); el.dispatchEvent(new Event('input', { bubbles: true })); });
    mockApi.saveDraft.mockResolvedValueOnce({ version: { version: 2 }, created: true });
    await act(async () => { Array.from(host.querySelectorAll('button')).find((b) => b.textContent === 'Save as draft')!.click(); });
    expect(mockApi.saveDraft).toHaveBeenCalledWith('p1', expect.objectContaining({ voice_id: 'UgBBYS2sOqTuMpoF3BR0', language: 'es-US', max_call_seconds: 300, kb_refs: ['admissions_knowledge', 'policies'], engine: 'conversation_relay',
      safety_policy: { bookingRequiresHumanApproval: true, maxToolCallsPerCall: 20 } }));
  });

  it('without a catalog the editor still works with the server default voice; no accessibility violations', async () => {
    mockApi.getCatalog.mockRejectedValueOnce(new Error('offline'));
    await render();
    expect(Array.from($<HTMLSelectElement>('#vs-voice').options).map((o) => o.value)).toEqual(['']);
    const r = await axe.run(host);
    expect(r.violations.map((v) => v.id)).toEqual([]);
  });
});
