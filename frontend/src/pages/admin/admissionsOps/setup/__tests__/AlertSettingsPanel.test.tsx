import React from 'react';
import { act } from 'react-dom/test-utils';
import { createRoot, type Root } from 'react-dom/client';
import AlertSettingsPanel from '../AlertSettingsPanel';
import ScheduledBriefing from '../../today/ScheduledBriefing';
import { getAlertSettings, getBriefing, saveSchedule, saveThresholds, type AlertSettings } from '../../../../../services/admissionsOpsBriefingApi';

jest.mock('../../../../../services/admissionsOpsBriefingApi', () => ({ getAlertSettings: jest.fn(), saveThresholds: jest.fn(), saveSchedule: jest.fn(), getBriefing: jest.fn() }));
const get = getAlertSettings as unknown as jest.Mock;
const saveT = saveThresholds as unknown as jest.Mock;
const saveS = saveSchedule as unknown as jest.Mock;
const brief = getBriefing as unknown as jest.Mock;

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const T = { paid_window_days: 90, registered_window_days: 30, inactive_days: 7, long_idle_days: 30, renewal_annual_days: 14, renewal_monthly_days: 7 };
const S: AlertSettings = { thresholds: T, defaults: T, schedule: { time: '07:30', recipients: ['taiwo@colaberry.com'] }, may_edit: true,
  changes: [{ id: 'c1', setting: 'admissions_ops_alert_thresholds', old_value: T, new_value: { ...T, inactive_days: 10 }, changed_by: 'ali@colaberry.com', changed_at: '2026-11-29T18:00:00.000Z' }] };
let host: HTMLDivElement; let root: Root;
beforeEach(() => { jest.clearAllMocks(); host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host); get.mockResolvedValue(S); });
afterEach(() => { act(() => root.unmount()); host.remove(); });
const flush = async () => { for (let i = 0; i < 4; i++) await act(async () => { await Promise.resolve(); }); };
const mount = async (el: React.ReactElement) => { await act(async () => { root.render(el); }); await flush(); };
const q = (id: string) => host.querySelector(`[data-testid="${id}"]`);
const set = (sel: string, v: string) => { const el = host.querySelector(sel) as HTMLInputElement; act(() => { Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value')?.set?.call(el, v); el.dispatchEvent(new Event('input', { bubbles: true })); }); };
const click = async (text: string) => { await act(async () => { ([...host.querySelectorAll('button')].find((b) => b.textContent === text) as HTMLButtonElement).click(); }); await flush(); };

describe('AO8.3 alert settings in Setup', () => {
  it('an editor saves thresholds and the schedule; the audit lists who changed what', async () => {
    saveT.mockResolvedValue({ thresholds: { ...T, inactive_days: 10 } }); saveS.mockResolvedValue({ schedule: { time: '08:00', recipients: [] } });
    await mount(<AlertSettingsPanel />);
    expect(q('alert-settings-changes')?.textContent).toContain('Alert thresholds changed by ali@colaberry.com');
    set('#th-inactive_days', '10');
    await click('Save thresholds');
    expect(saveT).toHaveBeenCalledWith({ ...T, inactive_days: 10 });
    expect(q('alert-settings-msg')?.textContent).toBe('Thresholds saved. The change is in the audit below.');
    set('#brief-time', '08:00'); set('#brief-to', 'taiwo@colaberry.com\nali@colaberry.com');
    await click('Save schedule');
    expect(saveS).toHaveBeenCalledWith({ time: '08:00', recipients: ['taiwo@colaberry.com', 'ali@colaberry.com'] });
  });
  it('someone who may not edit sees the values read-only and no save buttons; a refused save says why', async () => {
    get.mockResolvedValue({ ...S, may_edit: false, changes: [] });
    await mount(<AlertSettingsPanel />);
    expect((host.querySelector('#th-inactive_days') as HTMLInputElement).disabled).toBe(true);
    expect([...host.querySelectorAll('button')].length).toBe(0);
    expect(q('alert-settings-no-changes')).not.toBeNull();
    act(() => root.unmount()); root = createRoot(host);
    get.mockResolvedValue(S); saveT.mockRejectedValue(new Error('400'));
    await mount(<AlertSettingsPanel />);
    await click('Save thresholds');
    expect(q('alert-settings-msg')?.textContent).toContain('Not saved.');
  });
});

describe('AO8.3 the stored briefing on Today', () => {
  it('shows what was stored for you and where to start; none says when and for whom it is stored', async () => {
    brief.mockResolvedValue({ schedule_time: '07:30', briefing: { created_at: '2026-11-30T13:30:00.000Z', body: { day: '2026-11-30', total: 2, by_section: [], headline: '2 things need you: 2 in Payments. Start with Kevin.',
      start_with: [{ alert_id: 'a1', section: 'payments', subject: 'Kevin', reason: 'Recurring payment is past due.' }] } } });
    await mount(<ScheduledBriefing />);
    expect(q('scheduled-briefing')?.textContent).toContain('2 things need you: 2 in Payments. Start with Kevin.');
    expect(q('scheduled-briefing')?.textContent).toContain('Kevin: Recurring payment is past due.');
    act(() => root.unmount()); root = createRoot(host);
    brief.mockResolvedValue({ schedule_time: '07:30', briefing: null });
    await mount(<ScheduledBriefing />);
    expect(q('scheduled-briefing-none')?.textContent).toContain('stored at 07:30 Central for the people listed in Setup');
  });
});
