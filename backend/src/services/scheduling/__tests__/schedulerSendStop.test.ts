/**
 * Stop guard R4: the scheduler's in-process senders (Open House and session
 * reminders, missed-session mail, hot-lead calls).
 *
 * schedulerService.ts cannot be loaded in a unit test (it registers every cron
 * and imports most of the app), and plan X4 limits it to call-site edits. So:
 * the wrapper is tested behaviourally, and the call sites are pinned
 * statically: every guarded provider call must have its stop check before it,
 * and the reminder sweeps must not arm (stamp) a session the stop cut short.
 */
import * as fs from 'fs';
import * as path from 'path';

jest.mock('../../automatedSendStop', () => require('../../__tests__/helpers/automatedSendStopDouble').automatedSendStopModule());

import { stopDouble, ON, UNREADABLE } from '../../__tests__/helpers/automatedSendStopDouble';
import { heldBySendStop } from '../schedulerSendStop';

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

  it('Open House reminders check the stop before each send', () => guardedBefore('open_house_reminder', 'sendSessionReminder('));
  it('session reminders check the stop before each send', () => guardedBefore('session_reminders', 'sendSessionReminder('));
  it('missed-session mail is gated on the stop', () => {
    expect(src).toMatch(/const missedStopped = await heldBySendStop\('missed_session_email'[\s\S]{0,120}if \(!missedStopped\) await sendMissedSessionEmail\(/);
  });
  it('hot-lead calls check the stop before the send gate and before the dial', () => {
    guardedBefore('hot_lead_call', 'evaluateSend(');
    guardedBefore('hot_lead_call', 'triggerVoiceCall(');
  });
  it('a reminder sweep cut short by the stop does not arm the session', () => {
    expect(src).toContain('if (enrollments.length > 0 && !stopped24h)');
    expect(src).toContain('if (enrollments.length > 0 && !stopped1h)');
  });
});
