import React from 'react';
import { createRoot, Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';
import { MemoryRouter } from 'react-router-dom';
import axe from 'axe-core';
import VoiceLabTab from '../VoiceLabTab';
import NumbersRoutingTab from '../NumbersRoutingTab';
import type { CatalogVoice, RouteRow } from '../../../../services/voiceStudioApi';

const mockApi: Record<string, jest.Mock> = {
  getCatalog: jest.fn(), previewVoice: jest.fn(), createTrial: jest.fn(), trialClip: jest.fn(), scoreTrial: jest.fn(),
  startTestCall: jest.fn(), stopTestCall: jest.fn(), listNumbers: jest.fn(), listRoutes: jest.fn(), validateRoute: jest.fn(), applyRoute: jest.fn(), listAgents: jest.fn(),
};
jest.mock('../../../../services/voiceStudioApi', () => ({
  ...jest.requireActual('../../../../services/voiceStudioApi'),
  getCatalog: (...a: unknown[]) => mockApi.getCatalog(...a),
  previewVoice: (...a: unknown[]) => mockApi.previewVoice(...a),
  createTrial: (...a: unknown[]) => mockApi.createTrial(...a),
  trialClip: (...a: unknown[]) => mockApi.trialClip(...a),
  scoreTrial: (...a: unknown[]) => mockApi.scoreTrial(...a),
  startTestCall: (...a: unknown[]) => mockApi.startTestCall(...a),
  stopTestCall: (...a: unknown[]) => mockApi.stopTestCall(...a),
  listNumbers: (...a: unknown[]) => mockApi.listNumbers(...a),
  listRoutes: (...a: unknown[]) => mockApi.listRoutes(...a),
  listAgents: (...a: unknown[]) => mockApi.listAgents(...a),
  validateRoute: (...a: unknown[]) => mockApi.validateRoute(...a),
  applyRoute: (...a: unknown[]) => mockApi.applyRoute(...a),
}));

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const CATALOG: CatalogVoice[] = [
  { engine: 'openai_realtime', id: 'marin', label: 'Marin', recommended: true, preview: 'tts_approximation', source: 's' },
  { engine: 'openai_realtime', id: 'cedar', label: 'Cedar', recommended: true, preview: 'tts_approximation', source: 's' },
  { engine: 'conversation_relay', id: 'UgBBYS2sOqTuMpoF3BR0', label: 'Twilio default (en-US)', recommended: true, preview: 'test_call_only', source: 's' },
];
const ROUTE: RouteRow = { id: 'r1', path_key: 'interest', call_type: 'interest', brand_slug: 'colaberry', engine: 'synthflow_legacy', mode: 'legacy', canary_percent: 0, version_id: null, fallback: { kind: 'legacy' }, approved_by: null, approved_at: null, calls_7d: 4 };

let container: HTMLDivElement;
let root: Root;
const settle = async (): Promise<void> => { for (let i = 0; i < 6; i += 1) await act(async () => { await Promise.resolve(); }); };
async function render(el: React.ReactElement, at = '/'): Promise<void> {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => { root.render(<MemoryRouter initialEntries={[at]}>{el}</MemoryRouter>); });
  await settle();
}
const button = (label: string) => Array.from(container.querySelectorAll('button')).find((b) => (b.textContent ?? '').trim() === label) as HTMLButtonElement;
const click = async (label: string) => { await act(async () => { button(label).click(); }); await settle(); };
const text = (sel: string) => container.querySelector(sel)?.textContent ?? '';

beforeEach(() => { for (const f of Object.values(mockApi)) f.mockReset(); });
afterEach(() => { act(() => root.unmount()); container.remove(); });

describe('Voice Lab tab', () => {
  beforeEach(() => { mockApi.getCatalog.mockResolvedValue(CATALOG); });

  it('previews only catalog voices and says which voices can only be heard on a call', async () => {
    mockApi.previewVoice.mockResolvedValue('blob:preview');
    await render(<VoiceLabTab />);
    expect(button('Twilio default (en-US)')).toBeUndefined();
    expect(container.textContent).toContain('Heard only on a test call');
    await click('Marin (recommended)');
    expect(mockApi.previewVoice).toHaveBeenCalledWith('marin', expect.stringContaining("I'm an AI"));
    expect(container.querySelector('[data-testid="preview-audio"]')?.getAttribute('src')).toBe('blob:preview');
  });

  it('a blind trial shows only X and Y until a preference is saved, then reveals', async () => {
    mockApi.createTrial.mockResolvedValue({ trialId: 't1', text: 'x', scored: false });
    mockApi.trialClip.mockResolvedValue('blob:clip');
    mockApi.scoreTrial.mockResolvedValue({ trialId: 't1', text: 'x', scored: true, preferred: 'X', reveal: { X: 'cedar', Y: 'marin' } });
    await render(<VoiceLabTab />);
    await click('Start a blind comparison');
    await click('Play X');
    const before = text('[data-testid="trial"]');
    expect(before).toContain('X');
    expect(before).not.toMatch(/marin|cedar|Marin|Cedar/);
    await click('Prefer X');
    expect(mockApi.scoreTrial).toHaveBeenCalledWith('t1', 'X');
    expect(text('[data-testid="reveal"]')).toBe('Saved: X. X was cedar, Y was marin.');
  });

  it('dry run is the default: nothing is dialed, spend reads $0.00; live asks the Test Lab and can be stopped', async () => {
    mockApi.startTestCall.mockResolvedValue({ callId: 'c1' });
    mockApi.stopTestCall.mockResolvedValue(undefined);
    await render(<VoiceLabTab />);
    expect(text('[data-testid="estimate"]')).toContain('$0.00');
    await click('Dry run');
    expect(mockApi.startTestCall).not.toHaveBeenCalled();
    expect(text('[data-testid="lab-msg"]')).toContain('no phone was dialed');
    const toggle = container.querySelector('#vs-dry') as HTMLInputElement;
    await act(async () => { toggle.click(); });
    await settle();
    expect(text('[data-testid="estimate"]')).toContain('$1.04');
    await click('Start live test call');
    expect(mockApi.startTestCall).not.toHaveBeenCalled(); // VS3.7: nothing dials before the confirmation
    expect(text('[data-testid="confirm-live"]')).toContain('at most $1.04');
    await click('Cancel');
    expect(container.querySelector('[data-testid="confirm-live"]')).toBeNull();
    expect(mockApi.startTestCall).not.toHaveBeenCalled();
    await click('Start live test call');
    await click('Ring the test phone');
    expect(mockApi.startTestCall).toHaveBeenCalledTimes(1);
    expect(mockApi.startTestCall).toHaveBeenCalledWith(expect.stringMatching(/^lab-/), 'openai_realtime');
    await click('Stop call');
    expect(mockApi.stopTestCall).toHaveBeenCalledWith('c1');
  });

  it('has no serious accessibility violations', async () => {
    await render(<VoiceLabTab />);
    const r = await axe.run(container, { runOnly: ['wcag2a', 'wcag2aa'] });
    expect(r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => v.id)).toEqual([]);
  });
});

describe('Numbers & Routing tab', () => {
  beforeEach(() => {
    mockApi.listNumbers.mockResolvedValue([{ id: 'n1', provider: 'twilio', provider_number_id: 'PN1', number_ref: 'test-line', ownership: 'owned', status: 'active', capabilities: { voice: true }, routing_policy: {}, brand_slug: null, verified_caller_id: false }]);
    mockApi.listRoutes.mockResolvedValue([ROUTE]);
    mockApi.listAgents.mockResolvedValue([]);
  });

  it('shows numbers by reference only', async () => {
    await render(<NumbersRoutingTab />);
    expect(text('[data-testid="numbers"]')).toContain('test-line');
    expect(container.textContent).not.toMatch(/\+1\d{10}/);
  });

  it('shows capabilities, inbound mapping and each route fallback; a human line asks for its reference', async () => {
    mockApi.listRoutes.mockResolvedValue([{ ...ROUTE, fallback: { kind: 'human_line', ref: 'admissions-line' } }]);
    mockApi.validateRoute.mockResolvedValue({ ok: false, issues: ['x'] });
    await render(<NumbersRoutingTab />);
    expect(text('[data-testid="numbers"]')).toContain('Can do voice. Inbound off. Agent: none (test profile)');
    expect(text('[data-testid="fallback-r1"]')).toBe('human line (admissions-line)');
    await click('Change');
    expect((container.querySelector('#vr-ref') as HTMLInputElement).value).toBe('admissions-line');
    await click('Validate and show impact');
    expect(mockApi.validateRoute).toHaveBeenCalledWith('r1', expect.objectContaining({ fallback: { kind: 'human_line', ref: 'admissions-line' } }));
  });

  it('VS4.5: editing another field keeps the canary audience, and it can be edited', async () => {
    mockApi.listRoutes.mockResolvedValue([{ ...ROUTE, mode: 'canary', canary_percent: 10, fallback: { kind: 'legacy', audience: ['lead:42', 'lead:43'] } }]);
    mockApi.validateRoute.mockResolvedValue({ ok: false, issues: ['x'] });
    await render(<NumbersRoutingTab />);
    await click('Change');
    const area = container.querySelector('#vr-audience') as HTMLTextAreaElement;
    expect(area.value).toBe('lead:42\nlead:43');
    const fb = container.querySelector('#vr-fallback') as HTMLSelectElement;
    await act(async () => { fb.value = 'voicemail'; fb.dispatchEvent(new Event('change', { bubbles: true })); });
    await click('Validate and show impact');
    expect(mockApi.validateRoute).toHaveBeenLastCalledWith('r1', expect.objectContaining({ fallback: { kind: 'voicemail', audience: ['lead:42', 'lead:43'] } }));
    await act(async () => { Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(area, 'lead:7'); area.dispatchEvent(new Event('input', { bubbles: true })); });
    await click('Validate and show impact');
    expect(mockApi.validateRoute).toHaveBeenLastCalledWith('r1', expect.objectContaining({ fallback: { kind: 'voicemail', audience: ['lead:7'] } }));
  });

  it('VS4.6: a route closed to Synthflow keeps that closure through an edit and allows up to 100 percent; others stay at 50', async () => {
    mockApi.listRoutes.mockResolvedValue([
      { ...ROUTE, mode: 'canary', canary_percent: 50, fallback: { kind: 'none', audience: ['lead:42'], legacyFallback: false } },
      { ...ROUTE, id: 'r2', path_key: 'other', mode: 'canary', canary_percent: 10, fallback: { kind: 'legacy', audience: ['lead:43'] } },
    ]);
    mockApi.validateRoute.mockResolvedValue({ ok: false, issues: ['x'] });
    await render(<NumbersRoutingTab />);
    const changeButtons = Array.from(container.querySelectorAll('button')).filter((b) => b.textContent === 'Change');
    await act(async () => { changeButtons[0].click(); });
    const pct = container.querySelector('#vr-canary') as HTMLInputElement;
    expect(pct.max).toBe('100');
    const fb = container.querySelector('#vr-fallback') as HTMLSelectElement;
    await act(async () => { fb.value = 'voicemail'; fb.dispatchEvent(new Event('change', { bubbles: true })); });
    await click('Validate and show impact');
    expect(mockApi.validateRoute).toHaveBeenLastCalledWith('r1', expect.objectContaining({ fallback: { kind: 'voicemail', audience: ['lead:42'], legacyFallback: false } }));
    await act(async () => { changeButtons[1].click(); });
    expect((container.querySelector('#vr-canary') as HTMLInputElement).max).toBe('50');
  });

  it('apply stays disabled until the exact change validates; a change after validating disables it again', async () => {
    mockApi.validateRoute.mockResolvedValue({ ok: true, validationToken: 'tok', impact: { callsLast7Days: 4, currentMode: 'legacy', movesRealCallers: true, summary: 'legacy -> canary' } });
    mockApi.applyRoute.mockResolvedValue(undefined);
    await render(<NumbersRoutingTab />);
    await click('Change');
    expect(button('Apply change').disabled).toBe(true);
    await click('Validate and show impact');
    expect(text('[data-testid="route-impact"]')).toContain('moves real callers');
    expect(button('Apply change').disabled).toBe(false);
    const mode = container.querySelector('#vr-mode') as HTMLSelectElement;
    await act(async () => { mode.value = 'disabled'; mode.dispatchEvent(new Event('change', { bubbles: true })); });
    await settle();
    expect(button('Apply change').disabled).toBe(true);
    await click('Validate and show impact');
    await click('Apply change');
    expect(mockApi.applyRoute).toHaveBeenCalledWith('r1', expect.objectContaining({ mode: 'disabled' }), 'tok');
  });

  it('validation issues are listed and apply stays disabled', async () => {
    mockApi.validateRoute.mockResolvedValue({ ok: false, issues: ['canary needs between 1 and 50 percent'] });
    await render(<NumbersRoutingTab />);
    await click('Change');
    await click('Validate and show impact');
    expect(text('[data-testid="route-issues"]')).toContain('canary needs');
    expect(button('Apply change').disabled).toBe(true);
  });

  it('a refused apply explains it', async () => {
    mockApi.validateRoute.mockResolvedValue({ ok: true, validationToken: 'tok', impact: { callsLast7Days: 0, currentMode: 'legacy', movesRealCallers: false, summary: 's' } });
    mockApi.applyRoute.mockRejectedValue({ response: { status: 403 } });
    await render(<NumbersRoutingTab />);
    await click('Change');
    await click('Validate and show impact');
    await click('Apply change');
    expect(text('[data-testid="route-msg"]')).toContain('approver role');
  });

  describe('AB2.1: choosing a version without typing an id', () => {
    const agent = (name: string, id: string, version: number) => ({
      profile: { id: `p-${id}`, name, brand_slug: 'colaberry', agent_key: name.toLowerCase(), direction: 'outbound', status: 'active', active_version_id: id, updated_at: '' },
      versions: { total: 1, drafts: 0, approved: 0 }, active: { id, version, engine: 'conversation_relay', language: 'en-US', content_hash: 'h', approved_by: 'x', approved_at: null },
    });
    const V3 = '33333333-3333-4333-8333-333333333333';
    const OLD = '22222222-2222-4222-8222-222222222222';
    const select = () => container.querySelector('#vr-version') as HTMLSelectElement;
    const options = () => Array.from(select().options).map((o) => o.textContent);

    it('the preselect fills only the FIRST route opened; a later Change keeps that route its own version', async () => {
      mockApi.listAgents.mockResolvedValue([agent('Cory', V3, 3)]);
      mockApi.listRoutes.mockResolvedValue([{ ...ROUTE, version_id: OLD }]);
      await render(<NumbersRoutingTab />, `/admin/voice-studio/numbers?version=${V3}`);
      await click('Change');
      expect(select().value).toBe(V3);
      await click('Cancel');
      await click('Change');
      expect(select().value).toBe(OLD); // not overwritten again
      expect(container.querySelector('[data-testid="use-on-route"]')).toBeNull();
    });

    it('an agent list that fails to load does not hide numbers and routes, and claims nothing about versions', async () => {
      mockApi.listAgents.mockRejectedValue({ response: { status: 500 } });
      mockApi.listRoutes.mockResolvedValue([{ ...ROUTE, version_id: OLD }]);
      await render(<NumbersRoutingTab />);
      expect(text('[data-testid="numbers"]')).toContain('test-line');
      expect(text('[data-testid="agents-failed"]')).toContain('Agents could not be loaded');
      expect(text('[data-testid="agent-r1"]')).toBe('version 22222222');
      expect(container.textContent).not.toContain('calls go to Synthflow');
    });

    it('the version is a picker of published versions; a route on an unpublished version says calls fall back', async () => {
      mockApi.listAgents.mockResolvedValue([agent('Cory', V3, 3)]);
      mockApi.listRoutes.mockResolvedValue([{ ...ROUTE, mode: 'canary', canary_percent: 5, version_id: OLD }]);
      mockApi.validateRoute.mockResolvedValue({ ok: false, issues: ['x'] });
      await render(<NumbersRoutingTab />);
      expect(text('[data-testid="agent-r1"]')).toContain('not published, calls go to Synthflow');
      await click('Change');
      expect(select().tagName).toBe('SELECT');
      expect(options()).toEqual(['None', 'version 22222222 (not published: calls go to Synthflow)', 'Cory v3, Engine A (Conversation Relay)']);
      await act(async () => { select().value = V3; select().dispatchEvent(new Event('change', { bubbles: true })); });
      await click('Validate and show impact');
      expect(mockApi.validateRoute).toHaveBeenLastCalledWith('r1', expect.objectContaining({ versionId: V3, mode: 'canary' }));
    });

    it('"Use on route" preselects the version in whichever route is opened; nothing is applied until validate + apply', async () => {
      mockApi.listAgents.mockResolvedValue([agent('Cory', V3, 3)]);
      await render(<NumbersRoutingTab />, `/admin/voice-studio/numbers?version=${V3}`);
      expect(text('[data-testid="use-on-route"]')).toContain('Cory v3');
      await click('Change');
      expect(select().value).toBe(V3);
      expect(mockApi.validateRoute).not.toHaveBeenCalled();
      expect(mockApi.applyRoute).not.toHaveBeenCalled();
    });

    it('a version that is not published cannot be preselected, and says to publish first', async () => {
      mockApi.listAgents.mockResolvedValue([agent('Cory', V3, 3)]);
      await render(<NumbersRoutingTab />, `/admin/voice-studio/numbers?version=${OLD}`);
      expect(text('[data-testid="use-on-route-stale"]')).toContain('Publish it first');
      await click('Change');
      expect(select().value).toBe('');
    });

    it('live mode still needs the typed confirmation', async () => {
      mockApi.listAgents.mockResolvedValue([agent('Cory', V3, 3)]);
      await render(<NumbersRoutingTab />);
      await click('Change');
      const mode = container.querySelector('#vr-mode') as HTMLSelectElement;
      await act(async () => { mode.value = 'live'; mode.dispatchEvent(new Event('change', { bubbles: true })); });
      await settle();
      expect(container.querySelector('#vr-confirm')).not.toBeNull();
    });
  });

  it('has no serious accessibility violations', async () => {
    await render(<NumbersRoutingTab />);
    await click('Change');
    const r = await axe.run(container, { runOnly: ['wcag2a', 'wcag2aa'] });
    expect(r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => v.id)).toEqual([]);
  });
});
