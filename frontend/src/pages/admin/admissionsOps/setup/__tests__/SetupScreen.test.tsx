import React from 'react';
import { act } from 'react-dom/test-utils';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import SetupScreen, { lastSync, setupSignal } from '../SetupScreen';
import { checkSystems, getSystems, type SystemFreshness, type SystemsPayload } from '../../../../../services/admissionsOpsApi';
import { getAgentLog, type LogRow } from '../../../../../services/admissionsOpsAgentLogApi';

jest.mock('../../../../../services/admissionsOpsApi', () => ({ getSystems: jest.fn(), checkSystems: jest.fn() }));
// AO4.3: the audit log on Setup reads its own module.
jest.mock('../../../../../services/admissionsOpsAgentLogApi', () => ({ getAgentLog: jest.fn() }));

const mockGet = getSystems as jest.Mock;
const mockCheck = checkSystems as jest.Mock;

/** AO3.4 Setup, Connected systems: ok, stale, down, never synced, not connected, each stated plainly. */
const NOW = '2026-12-01T15:00:00.000Z';
const base = (id: SystemFreshness['id'], name: string, over: Partial<SystemFreshness>): SystemFreshness => ({
  id, name, record_for: `${name} records`, connection: 'live', connects_via: `${name} API, read only`, agent_reads: `${name} facts`, needed: null,
  status: 'ok', synced_at: '2026-12-01T14:58:00.000Z', last_checked_at: '2026-12-01T14:58:00.000Z', error_class: null, stale_after_min: 60, ...over,
});
const SYSTEMS: SystemFreshness[] = [
  base('app_colaberry', 'app.colaberry', {}),
  base('ghl', 'GHL', { status: 'down', synced_at: '2026-12-01T13:00:00.000Z', error_class: 'TimeoutError' }),
  base('paysimple', 'PaySimple', { status: 'stale', synced_at: '2026-11-30T09:00:00.000Z' }),
  base('gmail', 'Gmail', { status: 'stale', synced_at: null, last_checked_at: null }),
  base('tfc', 'TFC portal', { connection: 'fixture', status: 'not_connected', synced_at: null, last_checked_at: null, connects_via: 'Not connected', agent_reads: 'Nothing yet', needed: 'A read path into the TFC portal' }),
  base('retool', 'Retool', { connection: 'fixture', status: 'not_connected', synced_at: null, needed: 'Read access' }),
  base('zendesk', 'Zendesk', { connection: 'fixture', status: 'not_connected', synced_at: null, needed: 'A token' }),
  base('sheets', 'Google Sheets', { connection: 'fixture', status: 'not_connected', synced_at: null, needed: 'Which sheets' }),
];
const PAYLOAD: SystemsPayload = { generated_at: NOW, systems: SYSTEMS };

let host: HTMLDivElement; let root: Root;
const mockLog = getAgentLog as jest.Mock;
beforeEach(() => { host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host); mockLog.mockResolvedValue([]); });
afterEach(() => { act(() => root.unmount()); host.remove(); });
const mount = async () => {
  await act(async () => { root.render(<MemoryRouter><SetupScreen /></MemoryRouter>); });
  await act(async () => { await Promise.resolve(); });
};
const q = (id: string) => host.querySelector(`[data-testid="${id}"]`);

describe('AO3.4 Setup, Connected systems', () => {
  it('lists all eight systems with a true status each', async () => {
    mockGet.mockResolvedValue(PAYLOAD);
    await mount();
    expect(host.querySelectorAll('[data-testid^="setup-system-"]')).toHaveLength(8);
    const status = (id: string) => q(`setup-status-${id}`)?.getAttribute('data-status');
    expect([status('app_colaberry'), status('ghl'), status('paysimple'), status('gmail'), status('tfc')]).toEqual(['ok', 'down', 'stale', 'stale', 'not_connected']);
  });

  it('ok reads Up to date; down says Down with its class and keeps the last good pull', async () => {
    mockGet.mockResolvedValue(PAYLOAD);
    await mount();
    expect(q('setup-status-app_colaberry')?.textContent).toMatch(/Up to date/);
    expect(q('setup-status-ghl')?.textContent).toMatch(/Down \(TimeoutError\)/);
    expect(q('setup-sync-ghl')?.textContent).not.toBe('Never synced');
  });

  it('a system past its limit renders stale and says the limit', async () => {
    mockGet.mockResolvedValue(PAYLOAD);
    await mount();
    expect(q('setup-status-paysimple')?.textContent).toMatch(/Stale \(over 60 min\)/);
  });

  it('a LIVE system never checked reads Stale (never synced), never "over N min"', async () => {
    mockGet.mockResolvedValue(PAYLOAD);
    await mount();
    const chip = q('setup-status-gmail')?.textContent ?? '';
    expect(chip).toMatch(/Stale \(never synced\)/);
    expect(chip).not.toMatch(/over/);
  });

  it('never synced says so; a not-connected system says what is needed', async () => {
    mockGet.mockResolvedValue(PAYLOAD);
    await mount();
    expect(q('setup-sync-gmail')?.textContent).toBe('Never synced');
    expect(q('setup-sync-tfc')?.textContent).toBe('Not connected');
    expect(q('setup-needed-tfc')?.textContent).toBe('Needed: A read path into the TFC portal');
    expect(q('setup-needed-app_colaberry')).toBeNull();
  });

  it('Check now runs the check and shows its result', async () => {
    mockGet.mockResolvedValue(PAYLOAD);
    mockCheck.mockResolvedValue({ generated_at: NOW, systems: SYSTEMS.map((s) => (s.id === 'ghl' ? { ...s, status: 'ok', error_class: null } : s)) });
    await mount();
    await act(async () => { (q('setup-check') as HTMLButtonElement).click(); });
    await act(async () => { await Promise.resolve(); });
    expect(mockCheck).toHaveBeenCalledTimes(1);
    expect(q('setup-status-ghl')?.getAttribute('data-status')).toBe('ok');
  });

  it('a failed load says nothing is current, and offers a retry', async () => {
    mockGet.mockRejectedValue(new Error('500'));
    await mount();
    expect(q('setup-error')?.textContent).toMatch(/Nothing here is current/);
  });

  it('the page trust signal is an error when anything is down, and counts what is connected', () => {
    expect(setupSignal(SYSTEMS, NOW)).toMatchObject({ level: 'error', summary: '4 of 8 connected, 1 down, 2 stale' });
    expect(setupSignal(SYSTEMS.filter((s) => s.status === 'ok' || s.connection === 'fixture'), NOW)).toMatchObject({ level: 'live' });
    expect(lastSync(SYSTEMS[3], new Date(NOW))).toBe('Never synced');
  });
});

describe('AO4.3 the audit log on Setup', () => {
  const row = (over: Partial<LogRow>): LogRow => ({
    id: 'r1', request_id: 'req-00000001', created_at: '2026-12-01T14:00:00.000Z', actor_kind: 'agent', agent_id: 'aura', on_behalf_of: 'taiwo@example.test',
    mode: 'answer', intent_type: 'invoke', screen: 'student360', action: 'student360.summarize', level: 2, params: {},
    sources_read: [{ system: 'app_colaberry', ref: 'e-1' }, { system: 'tfc', ref: 't-1' }], outcome: 'done', reason: null, approval_id: null, ...over,
  });
  it('lists each request with who it acted for, how it ended, and every record it read', async () => {
    mockGet.mockResolvedValue(PAYLOAD);
    mockLog.mockResolvedValue([row({}), row({ id: 'r2', outcome: 'refused', reason: 'not_found', sources_read: [] })]);
    await mount();
    await act(async () => { await Promise.resolve(); });
    const rows = host.querySelectorAll('[data-testid="audit-row"]');
    expect(rows).toHaveLength(2);
    expect(rows[0].textContent).toContain('for taiwo@example.test');
    expect(rows[0].querySelector('[data-testid="audit-sources"]')?.textContent).toBe('app_colaberry: e-1, tfc: t-1');
    expect(rows[1].getAttribute('data-outcome')).toBe('refused');
    expect(rows[1].textContent).toContain('not_found');
    expect(mockLog).toHaveBeenCalledWith({ limit: 50 });
  });
  it('filters by who sent it and how it ended', async () => {
    mockGet.mockResolvedValue(PAYLOAD);
    await mount();
    const pick = async (id: string, value: string) => act(async () => {
      const el = q(id) as HTMLSelectElement;
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(el, value);
      el.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await pick('audit-filter-actor', 'agent');
    await pick('audit-filter-outcome', 'failed');
    expect(mockLog).toHaveBeenLastCalledWith({ actor: 'agent', outcome: 'failed', limit: 50 });
    expect(q('audit-empty')).not.toBeNull();
  });
  it('a log failure says so; a systems failure never hides the log', async () => {
    mockGet.mockRejectedValue(new Error('down'));
    mockLog.mockRejectedValue(new Error('down'));
    await mount();
    await act(async () => { await Promise.resolve(); });
    expect(q('setup-error')).not.toBeNull();
    expect(q('audit-error')?.textContent).toContain('The audit log did not load.');
  });
});
