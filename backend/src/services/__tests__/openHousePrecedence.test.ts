/**
 * The Open House precedence rule (Ali 2026-11-18) and its Dec 4 fix: the follow-up of an Open
 * House is not held back by that same Open House's countdown, but is still held by the next one.
 */
jest.mock('../../config/database', () => ({ sequelize: { query: jest.fn() } }));

import { openHousePrecedenceUntil, ownFollowupSession, NEAR_COUNTDOWN_TOUCHES_SQL, PRECEDENCE_READ_FAIL_RETRY_MS } from '../openHousePrecedence';

const NOW = Date.parse('2026-12-04T16:00:00Z');
const LAST_REMINDER = '2026-12-04T00:15:00Z'; // 6:15 PM CST Dec 3

describe('ownFollowupSession', () => {
  it('names the session only for an Open House follow-up row', () => {
    expect(ownFollowupSession({ event_followup: true, event_session_id: 'adb9de2c' })).toBe('adb9de2c');
    expect(ownFollowupSession({ event_followup: true })).toBeNull();
    expect(ownFollowupSession({ event_session_id: 'adb9de2c' })).toBeNull(); // a countdown or other row
    expect(ownFollowupSession({ event_followup: 'true', event_session_id: 'x' })).toBeNull();
    expect(ownFollowupSession(null)).toBeNull();
    expect(ownFollowupSession({ event_followup: true, event_session_id: '  ' })).toBeNull();
  });
});

describe('the SQL', () => {
  it('excludes only the countdown of the followed-up session, and only when one is given', () => {
    expect(NEAR_COUNTDOWN_TOUCHES_SQL).toMatch(/CAST\(:ownSession AS text\) IS NULL OR COALESCE\(metadata->>'event_session_id', ''\) <> CAST\(:ownSession AS text\)/);
    expect(NEAR_COUNTDOWN_TOUCHES_SQL).toMatch(/event_countdown'\) = 'true'/);
  });
});

describe('openHousePrecedenceUntil', () => {
  it('a Dec 3 thank-you is NOT held by the Dec 3 reminder (the query is told its own session)', async () => {
    const query = jest.fn(async () => []);
    const until = await openHousePrecedenceUntil({ lead_id: 7, metadata: { event_followup: true, event_session_id: 'dec3' } }, { query, now: () => NOW });
    expect(until).toBeNull();
    expect((query.mock.calls[0] as any)[1].replacements).toEqual({ leadId: 7, ownSession: 'dec3' });
  });

  it('a touch from another campaign is still held 24 hours after the reminder', async () => {
    const query = jest.fn(async () => [{ at: LAST_REMINDER }]);
    const until = await openHousePrecedenceUntil({ lead_id: 7, metadata: { alumni_holiday: true } }, { query, now: () => NOW });
    expect(until?.toISOString()).toBe('2026-12-05T00:15:00.000Z');
    expect((query.mock.calls[0] as any)[1].replacements.ownSession).toBeNull();
  });

  it('a follow-up is still held by the NEXT Open House countdown (rows the query returns)', async () => {
    const query = jest.fn(async () => [{ at: new Date('2026-12-10T00:30:00Z') }]);
    const until = await openHousePrecedenceUntil({ lead_id: 7, metadata: { event_followup: true, event_session_id: 'dec3' } }, { query, now: () => NOW });
    expect(until?.toISOString()).toBe('2026-12-11T00:30:00.000Z');
  });

  it('fails closed: an unreadable lookup holds the send one hour, never sends', async () => {
    const query = jest.fn(async () => { throw new Error('connection reset'); });
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    const until = await openHousePrecedenceUntil({ lead_id: 7, metadata: {} }, { query, now: () => NOW });
    expect(until?.getTime()).toBe(NOW + PRECEDENCE_READ_FAIL_RETRY_MS);
    warn.mockRestore();
  });

  it('is the same answer when asked twice (no state)', async () => {
    const query = jest.fn(async () => [{ at: LAST_REMINDER }]);
    const a = await openHousePrecedenceUntil({ lead_id: 1, metadata: {} }, { query, now: () => NOW });
    const b = await openHousePrecedenceUntil({ lead_id: 1, metadata: {} }, { query, now: () => NOW });
    expect(a?.getTime()).toBe(b?.getTime());
  });
});
