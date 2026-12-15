/**
 * Stop guard R4: Open House reminders to an event's registrations (moved out of
 * schedulerService.ts). A hold by the stop, at stop A or mid-loop at stop B, stamps the
 * held registrations for that window, so nothing held is sent after the stop clears (X5).
 * Mirrors the cohort tests in schedulerSendStop.test.ts, for both windows.
 */
jest.mock('../../automatedSendStop', () => require('../../__tests__/helpers/automatedSendStopDouble').automatedSendStopModule());
// The module imports these at load; the tests inject deps instead.
jest.mock('../../emailService', () => ({ sendSessionReminder: jest.fn() }));
jest.mock('../../../models', () => ({ Enrollment: { findAll: jest.fn() } }));
jest.mock('../../openHouseReminders', () => ({ listRegistrationsAwaitingReminder: jest.fn(), markRegistrationReminded: jest.fn() }));

import { stopDouble, ON, UNREADABLE, CLEAR } from '../../__tests__/helpers/automatedSendStopDouble';
import { readAutomatedSendStop } from '../../automatedSendStop';
import { readSessionReminderStopA } from '../cohortSessionReminders';
import {
  remindOpenHouseRegistrations, MAX_HELD_BATCHES, type OpenHouseReminderDeps, type OpenHouseReminderSession,
} from '../openHouseRegistrationReminders';
import type { ReminderRecipient } from '../../openHouseReminders';

const session: OpenHouseReminderSession = {
  id: 'oh-sess', session_number: 0, title: 'Open House', session_date: '2026-12-10', start_time: '18:30',
  meeting_link: null, materials_json: null,
};
const EVENT = 'evt-1';

/** In-memory open_house_registrations: `stamps` is the per-window column. */
function makeStore(n: number, opts: { pausedEnrollment?: string; cap?: number } = {}) {
  const regs: Array<ReminderRecipient & { stamps: Record<string, Date | null> }> = Array.from({ length: n }, (_, i) => ({
    registration_id: `r${i + 1}`, email: `r${i + 1}@example.test`, name: `Reg ${i + 1}`,
    enrollment_id: i === 0 && opts.pausedEnrollment ? opts.pausedEnrollment : null,
    stamps: { '24h': null, '1h': null },
  }));
  const send = jest.fn(async () => undefined);
  const deps: OpenHouseReminderDeps = {
    listPending: async (_e, w) => regs.filter((r) => r.stamps[w] === null).slice(0, opts.cap ?? 500),
    findEnrollments: async (ids) => ids.map((id) => ({ id, notifications_paused_at: id === opts.pausedEnrollment ? new Date() : null })),
    mark: async (id, w) => { const r = regs.find((x) => x.registration_id === id)!; if (r.stamps[w] === null) r.stamps[w] = new Date(); },
    send,
    readStop: readAutomatedSendStop,
  };
  return { regs, send, deps };
}

describe.each(['24h', '1h'] as const)('Open House registration reminders under the stop (%s window)', (window) => {
  let warn: jest.SpyInstance;
  let log: jest.SpyInstance;
  let err: jest.SpyInstance;
  const heldLines = (): Array<Record<string, any>> => warn.mock.calls
    .map((c) => { try { return JSON.parse(String(c[0])); } catch { return null; } })
    .filter((l) => l && l.event === 'open_house_reminder.held_by_stop');

  /** One SessionReminders tick as the cron runs it: stop A once, then the registrations. */
  async function tick(deps: OpenHouseReminderDeps) {
    const stopA = await readSessionReminderStopA(readAutomatedSendStop);
    return remindOpenHouseRegistrations(session, EVENT, window, stopA, deps);
  }

  beforeEach(() => {
    stopDouble.reset();
    warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    log = jest.spyOn(console, 'log').mockImplementation(() => undefined);
    err = jest.spyOn(console, 'error').mockImplementation(() => undefined);
  });
  afterEach(() => { warn.mockRestore(); log.mockRestore(); err.mockRestore(); });

  it('stop B fires on the 3rd registration: 2 sends, the 3rd stamped as decided and logged; a clear rerun sends 0', async () => {
    const { regs, send, deps } = makeStore(3);
    stopDouble.sequence(CLEAR, CLEAR, CLEAR, ON); // stop A, then stop B per registration: CLEAR, CLEAR, ON
    const res = await tick(deps);
    expect(send).toHaveBeenCalledTimes(2);
    expect(send.mock.calls.map((c: any[]) => c[0].to)).toEqual(['r1@example.test', 'r2@example.test']);
    expect((send.mock.calls[0] as any[])[0]).toMatchObject({ isOpenHouse: true, isOneHour: window === '1h' });
    expect(regs.every((r) => r.stamps[window] instanceof Date)).toBe(true);
    expect(res).toEqual({ sent: 2, withheld: 0, held: 1 });
    expect(heldLines()).toEqual([expect.objectContaining({
      error_class: 'AutomatedSendBlocked',
      context: expect.objectContaining({ session_id: 'oh-sess', event_id: EVENT, window, sent: 2, held: 1, unstamped_remaining: 0, cause: 'flag_on' }),
    })]);

    stopDouble.always(CLEAR);
    send.mockClear();
    await tick(deps);
    expect(send).not.toHaveBeenCalled();
  });

  it('stop A on for the whole run: 0 sends, all stamped, held logged; a clear rerun sends 0', async () => {
    const { regs, send, deps } = makeStore(3);
    stopDouble.always(ON);
    await tick(deps);
    expect(send).not.toHaveBeenCalled();
    expect(regs.every((r) => r.stamps[window] instanceof Date)).toBe(true);
    expect(heldLines()[0].context).toMatchObject({ sent: 0, held: 3, cause: 'flag_on' });

    stopDouble.always(CLEAR);
    await tick(deps);
    expect(send).not.toHaveBeenCalled();
  });

  it('stop A alone holds the run even when stop B would read clear', async () => {
    const { regs, send, deps } = makeStore(3);
    stopDouble.sequence(ON, CLEAR);
    await tick(deps);
    expect(send).not.toHaveBeenCalled();
    expect(regs.every((r) => r.stamps[window] instanceof Date)).toBe(true);
  });

  it('unreadable switch holds the same way (cause recorded)', async () => {
    const { send, deps } = makeStore(2);
    stopDouble.always(UNREADABLE);
    await tick(deps);
    expect(send).not.toHaveBeenCalled();
    expect(heldLines()[0].context.cause).toBe('unreadable');
  });

  it('a held list longer than one page is stamped to the end (bounded drain)', async () => {
    const { regs, send, deps } = makeStore(7, { cap: 3 });
    stopDouble.always(ON);
    await tick(deps);
    expect(send).not.toHaveBeenCalled();
    expect(regs.every((r) => r.stamps[window] instanceof Date)).toBe(true);
    expect(heldLines()[0].context).toMatchObject({ held: 7, unstamped_remaining: 0 });
    expect(MAX_HELD_BATCHES).toBeGreaterThan(1);
  });

  it('a failed stamp on a held row is logged as JSON, not swallowed', async () => {
    const { send, deps } = makeStore(2);
    stopDouble.always(ON);
    const failing = { ...deps, mark: jest.fn(async () => { throw Object.assign(new Error('db'), { code: 'ECONNREFUSED' }); }) };
    await tick(failing);
    expect(send).not.toHaveBeenCalled();
    const lines = err.mock.calls.map((c) => { try { return JSON.parse(String(c[0])); } catch { return null; } }).filter(Boolean);
    expect(lines).toContainEqual(expect.objectContaining({ event: 'open_house_reminder.held_stamp_failed', error_class: 'UpstreamUnavailable' }));
    expect(heldLines()[0].context).toMatchObject({ held: 0, unstamped_remaining: 2 });
  });

  it('control: switch clear -> 3 sends, all stamped, no held line; rerun sends 0', async () => {
    const { regs, send, deps } = makeStore(3);
    await tick(deps);
    expect(send).toHaveBeenCalledTimes(3);
    expect(regs.every((r) => r.stamps[window] instanceof Date)).toBe(true);
    expect(heldLines()).toEqual([]);
    send.mockClear();
    await tick(deps);
    expect(send).not.toHaveBeenCalled();
  });

  it('a paused account is withheld and stamped, the others sent (unchanged behaviour)', async () => {
    const { regs, send, deps } = makeStore(3, { pausedEnrollment: 'enr-paused' });
    const res = await tick(deps);
    expect(res).toEqual({ sent: 2, withheld: 1, held: 0 });
    expect(send.mock.calls.map((c: any[]) => c[0].to)).toEqual(['r2@example.test', 'r3@example.test']);
    expect(regs.every((r) => r.stamps[window] instanceof Date)).toBe(true);
  });

  it('a failed send is NOT stamped and is retried next tick (unchanged behaviour)', async () => {
    const { regs, send, deps } = makeStore(1);
    send.mockRejectedValueOnce(new Error('smtp'));
    await tick(deps);
    expect(regs[0].stamps[window]).toBeNull();
    await tick(deps);
    expect(send).toHaveBeenCalledTimes(2);
    expect(regs[0].stamps[window]).toBeInstanceOf(Date);
  });
});
