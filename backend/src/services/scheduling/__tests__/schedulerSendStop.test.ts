/**
 * Stop guard R4: the scheduler's in-process senders (Open House and session
 * reminders, missed-session mail, hot-lead calls).
 *
 * schedulerService.ts cannot be loaded in a unit test (it registers every cron
 * and imports most of the app), and plan X4 limits it to call-site edits. So:
 * the wrapper is tested behaviourally, and the call sites are pinned
 * statically: every guarded provider call must have its stop check before it.
 * The cohort session reminder loop was moved to cohortSessionReminders.ts and
 * is tested behaviourally below: a hold by the stop still arms the session,
 * so the next tick never re-mails members already sent (no per-recipient dedup).
 */
import * as fs from 'fs';
import * as path from 'path';

jest.mock('../../automatedSendStop', () => require('../../__tests__/helpers/automatedSendStopDouble').automatedSendStopModule());

// The moved reminder loop imports these at module load; the tests inject deps instead.
jest.mock('../../emailService', () => ({ sendSessionReminder: jest.fn() }));
jest.mock('../../../models', () => ({ Enrollment: { findAll: jest.fn() } }));

import { stopDouble, ON, UNREADABLE, CLEAR } from '../../__tests__/helpers/automatedSendStopDouble';
import { heldBySendStop } from '../schedulerSendStop';
import { readAutomatedSendStop } from '../../automatedSendStop';
import { readSessionReminderStopA, remindCohortSession, type ReminderSession, type CohortReminderDeps } from '../cohortSessionReminders';

describe('heldBySendStop', () => {
  let warn: jest.SpyInstance;
  beforeEach(() => { stopDouble.reset(); warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined); });
  afterEach(() => warn.mockRestore());

  it('answers false and logs nothing when clear', async () => {
    expect(await heldBySendStop('session_reminders', 'A')).toBe(false);
    expect(warn).not.toHaveBeenCalled();
  });

  it('answers true and logs one automated_send.held line when on', async () => {
    stopDouble.always(ON);
    expect(await heldBySendStop('hot_lead_call', 'B', { lead_id: 9 })).toBe(true);
    const line = JSON.parse(String(warn.mock.calls[0][0]));
    expect(line).toMatchObject({ event: 'automated_send.held', context: { source: 'hot_lead_call', stage: 'B', cause: 'flag_on', lead_id: 9 } });
  });

  it('treats an unreadable switch as stopped', async () => {
    stopDouble.always(UNREADABLE);
    expect(await heldBySendStop('missed_session_email', 'B')).toBe(true);
  });
});

describe('schedulerService call sites (static)', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', '..', 'schedulerService.ts'), 'utf8');

  /** The guard with `source` must appear within `window` chars before the `call` that follows it. */
  function guardedBefore(source: string, call: string, window = 600): void {
    const guard = `heldBySendStop('${source}'`;
    let idx = src.indexOf(guard);
    expect(idx).toBeGreaterThan(-1);
    let found = false;
    while (idx > -1) {
      const after = src.slice(idx, idx + window);
      if (after.includes(call)) { found = true; break; }
      idx = src.indexOf(guard, idx + 1);
    }
    expect(found).toBe(true);
  }

  it('Open House reminders go through openHouseRegistrationReminders with the tick-level stop A verdict', () => {
    // Behaviour (stop A / stop B / stamping) is tested in openHouseRegistrationReminders.test.ts.
    expect(src).toContain('await runOpenHouseReminderSweep(session, reminderStopA);');
    expect(src).toContain('await remindOpenHouseRegistrations(session, eventId, window, stopA);');
    expect(src).not.toContain('sendSessionReminder({'); // no direct reminder send left in the scheduler
  });
  it('missed-session mail is gated on the stop', () => {
    expect(src).toMatch(/const missedStopped = await heldBySendStop\('missed_session_email'[\s\S]{0,120}if \(!missedStopped\) await sendMissedSessionEmail\(/);
  });
  it('hot-lead calls check the stop before the send gate and before the dial', () => {
    guardedBefore('hot_lead_call', 'evaluateSend(');
    guardedBefore('hot_lead_call', 'triggerVoiceCall(');
  });
  it('cohort reminders go through cohortSessionReminders with the tick-level stop A verdict', () => {
    expect(src).toContain('const reminderStopA = await readSessionReminderStopA();');
    expect(src).toContain("await remindCohortSession(session, '24h', reminderStopA);");
    expect(src).toContain("await remindCohortSession(session, '1h', reminderStopA);");
  });
});

/**
 * Behaviour of the moved cohort reminder loop. `sendSessionReminder` has no
 * per-recipient dedup, so the session stamp is what prevents duplicates: a
 * hold by the stop (A or mid-loop B) must still arm the session (X5: terminal).
 */
describe.each(['24h', '1h'] as const)('cohort session reminders under the stop (%s window)', (window) => {
  const armField = window === '24h' ? 'reminder_24h_sent_at' : 'reminder_1h_sent_at';
  let warn: jest.SpyInstance;
  let log: jest.SpyInstance;
  let send: jest.Mock;
  const members = [1, 2, 3].map((n) => ({ id: `e${n}`, email: `m${n}@example.test`, full_name: `M ${n}`, notifications_paused_at: null }));

  function makeSession(): ReminderSession {
    const s: ReminderSession = {
      id: 'sess-1', cohort_id: 'c-1', session_number: 4, title: 'Week 4', session_date: '2026-12-10', start_time: '18:30',
      meeting_link: null, materials_json: null, email_trigger_config: null,
      reminder_24h_sent_at: null, reminder_1h_sent_at: null,
      update: jest.fn(async (values) => { Object.assign(s, values); return s; }),
    };
    return s;
  }
  const deps = (): CohortReminderDeps => ({
    findActiveMembers: async () => members,
    send,
    readStop: readAutomatedSendStop,
  });
  /** One SessionReminders tick, exactly as the cron runs it: stop A once, then the session. */
  async function tick(session: ReminderSession): Promise<void> {
    const stopA = await readSessionReminderStopA(readAutomatedSendStop);
    await remindCohortSession(session, window, stopA, deps());
  }
  const heldLines = (): Array<Record<string, any>> => warn.mock.calls
    .map((c) => { try { return JSON.parse(String(c[0])); } catch { return null; } })
    .filter((l) => l && l.event === 'session_reminder.held_by_stop');

  beforeEach(() => {
    stopDouble.reset();
    send = jest.fn(async () => undefined);
    warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    log = jest.spyOn(console, 'log').mockImplementation(() => undefined);
  });
  afterEach(() => { warn.mockRestore(); log.mockRestore(); });

  it('stop B fires on the 3rd member: exactly 2 sends, session armed, held count logged; a clear rerun sends nothing', async () => {
    const session = makeSession();
    stopDouble.sequence(CLEAR, CLEAR, CLEAR, ON); // stop A, then stop B per member: CLEAR, CLEAR, ON
    await tick(session);
    expect(send).toHaveBeenCalledTimes(2);
    expect(send.mock.calls.map((c) => c[0].to)).toEqual(['m1@example.test', 'm2@example.test']);
    expect(send.mock.calls[0][0].isOneHour).toBe(window === '1h');
    expect(session[armField]).toBeInstanceOf(Date);
    expect(heldLines()).toEqual([expect.objectContaining({
      error_class: 'AutomatedSendBlocked',
      context: expect.objectContaining({ session_id: 'sess-1', window, sent: 2, held: 1, cause: 'flag_on' }),
    })]);

    stopDouble.always(CLEAR);
    send.mockClear();
    await tick(session);
    expect(send).not.toHaveBeenCalled();
  });

  it('stop A on for the whole run: 0 sends, session armed, held count logged; a clear rerun sends nothing', async () => {
    const session = makeSession();
    stopDouble.always(ON);
    await tick(session);
    expect(send).not.toHaveBeenCalled();
    expect(session[armField]).toBeInstanceOf(Date);
    expect(heldLines()).toEqual([expect.objectContaining({
      context: expect.objectContaining({ session_id: 'sess-1', window, sent: 0, held: 3, cause: 'flag_on' }),
    })]);

    stopDouble.always(CLEAR);
    await tick(session);
    expect(send).not.toHaveBeenCalled();
  });

  it('stop A alone holds the run even when stop B would read clear', async () => {
    const session = makeSession();
    stopDouble.sequence(ON, CLEAR); // stop A on, every later read clear
    await tick(session);
    expect(send).not.toHaveBeenCalled();
    expect(session[armField]).toBeInstanceOf(Date);
    expect(heldLines()[0].context).toMatchObject({ sent: 0, held: 3 });
  });

  it('an unreadable switch at stop A holds the same way (cause recorded)', async () => {
    const session = makeSession();
    stopDouble.always(UNREADABLE);
    await tick(session);
    expect(send).not.toHaveBeenCalled();
    expect(session[armField]).toBeInstanceOf(Date);
    expect(heldLines()[0].context.cause).toBe('unreadable');
  });

  it('control: switch clear throughout -> 3 sends, armed, no held line; rerun sends nothing', async () => {
    const session = makeSession();
    await tick(session);
    expect(send).toHaveBeenCalledTimes(3);
    expect(session[armField]).toBeInstanceOf(Date);
    expect(heldLines()).toEqual([]);
    send.mockClear();
    await tick(session);
    expect(send).not.toHaveBeenCalled();
  });

  it('an empty roster is not armed (unchanged behaviour)', async () => {
    const session = makeSession();
    const result = await remindCohortSession(session, window, CLEAR, { ...deps(), findActiveMembers: async () => [] });
    expect(result.outcome).toBe('no_roster');
    expect(session[armField]).toBeNull();
  });
});
