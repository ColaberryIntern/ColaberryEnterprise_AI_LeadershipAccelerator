/**
 * communityDigestService tests (REQ-C6, BC #9985689758): the deduped daily
 * digest. Trust control: "keyed on (date, member) so re-runs never
 * double-send." No DB I/O — models mocked; communityCalendarService and
 * emailService are mocked at the module level (not their own model deps)
 * since this test only cares about how the digest job uses them.
 */

jest.mock('../../models/CommunityMember', () => ({ findAll: jest.fn() }));
jest.mock('../../models/CommunityPost', () => ({ count: jest.fn() }));
jest.mock('../../models/CommunityNotification', () => ({ count: jest.fn() }));
jest.mock('../../models/CommunityDigestLog', () => ({ findOrCreate: jest.fn() }));
jest.mock('../../models/Enrollment', () => ({}));
jest.mock('../../services/communityCalendarService', () => ({ getUpcomingEvents: jest.fn() }));
jest.mock('../../services/emailService', () => ({ sendCommunityDigestEmail: jest.fn() }));
jest.mock('../../services/automatedSendStop', () =>
  require('../../services/__tests__/helpers/automatedSendStopDouble').automatedSendStopModule());

import { Op } from 'sequelize';
import { runDailyDigest } from '../../services/communityDigestService';
import CommunityMember from '../../models/CommunityMember';
import CommunityPost from '../../models/CommunityPost';
import CommunityNotification from '../../models/CommunityNotification';
import CommunityDigestLog from '../../models/CommunityDigestLog';
import { getUpcomingEvents } from '../../services/communityCalendarService';
import { sendCommunityDigestEmail } from '../../services/emailService';
import { stopDouble, CLEAR, ON, UNREADABLE } from '../../services/__tests__/helpers/automatedSendStopDouble';

const findAllMembers = CommunityMember.findAll as jest.Mock;
const countPosts = CommunityPost.count as jest.Mock;
const countNotifications = CommunityNotification.count as jest.Mock;
const findOrCreateDigestLog = CommunityDigestLog.findOrCreate as jest.Mock;
const getUpcomingEventsMock = getUpcomingEvents as jest.Mock;
const sendCommunityDigestEmailMock = sendCommunityDigestEmail as jest.Mock;

beforeEach(() => {
  jest.clearAllMocks();
  stopDouble.reset();
  stopDouble.always(CLEAR);
  countPosts.mockResolvedValue(0);
  countNotifications.mockResolvedValue(0);
  getUpcomingEventsMock.mockResolvedValue([]);
});

const now = new Date('2026-07-14T08:00:00.000Z');
// `status` and `notifications_paused_at` are part of the fixture because the
// digest now reads them (see isDigestEligible). They were absent while the
// recipient query had no filter at all — which is precisely why no test here
// noticed that withdrawn and notification-paused members were being mailed
// every morning. A fixture that cannot express "this member opted out" cannot
// catch a sender that ignores the opt-out.
const memberA: any = { id: 'member-a', enrollment_id: 'enr-a', enrollment: { id: 'enr-a', cohort_id: 'cohort-1', email: 'ada@example.com', full_name: 'Ada Lovelace', status: 'active', notifications_paused_at: null } };
const memberB: any = { id: 'member-b', enrollment_id: 'enr-b', enrollment: { id: 'enr-b', cohort_id: 'cohort-1', email: 'grace@example.com', full_name: 'Grace Hopper', status: 'active', notifications_paused_at: null } };

describe('stop guard (R4)', () => {
  it('stopped: claims no digest-log row and sends nothing', async () => {
    stopDouble.always(ON);
    findAllMembers.mockResolvedValue([memberA, memberB]);
    const result = await runDailyDigest(now);
    expect(result).toEqual({ sent: 0, skipped: 0, errors: 0 });
    expect(findOrCreateDigestLog).not.toHaveBeenCalled();
    expect(sendCommunityDigestEmailMock).not.toHaveBeenCalled();
  });

  it('unreadable stop also holds', async () => {
    stopDouble.always(UNREADABLE);
    findAllMembers.mockResolvedValue([memberA]);
    await runDailyDigest(now);
    expect(findOrCreateDigestLog).not.toHaveBeenCalled();
    expect(sendCommunityDigestEmailMock).not.toHaveBeenCalled();
  });

  it('a stop landing mid-batch claims nothing for the members after it', async () => {
    stopDouble.sequence(CLEAR, ON);
    findAllMembers.mockResolvedValue([memberA, memberB]);
    findOrCreateDigestLog.mockResolvedValue([{ update: jest.fn() }, true]);
    const result = await runDailyDigest(now);
    expect(result.sent).toBe(1);
    expect(findOrCreateDigestLog).toHaveBeenCalledTimes(1);
    expect(sendCommunityDigestEmailMock).toHaveBeenCalledTimes(1);
  });

  it('flag off releases nothing held: the next run sends only that run\'s own digest', async () => {
    stopDouble.always(ON);
    findAllMembers.mockResolvedValue([memberA]);
    await runDailyDigest(now);
    stopDouble.always(CLEAR);
    findOrCreateDigestLog.mockResolvedValue([{ update: jest.fn() }, true]);
    const next = new Date('2026-07-15T08:00:00.000Z');
    await runDailyDigest(next);
    expect(sendCommunityDigestEmailMock).toHaveBeenCalledTimes(1);
    expect(sendCommunityDigestEmailMock).toHaveBeenCalledWith(expect.objectContaining({ digestDate: '2026-07-15' }));
  });
});

describe('runDailyDigest', () => {
  it('happy path: sends one digest per member with an unsent log row for today', async () => {
    findAllMembers.mockResolvedValue([memberA]);
    findOrCreateDigestLog.mockResolvedValue([{ update: jest.fn() }, true]);

    const result = await runDailyDigest(now);

    expect(result).toEqual({ sent: 1, skipped: 0, errors: 0 });
    expect(sendCommunityDigestEmailMock).toHaveBeenCalledWith(
      expect.objectContaining({ to: 'ada@example.com', digestDate: '2026-07-14' })
    );
  });

  describe('DM notification count (offline-DM-notification fix)', () => {
    it('happy: unread new_message notifications are counted separately from the general mentions/replies bucket', async () => {
      findAllMembers.mockResolvedValue([memberA]);
      findOrCreateDigestLog.mockResolvedValue([{ update: jest.fn() }, true]);
      // First count() call excludes new_message (general bucket) -> 1;
      // second count() call is new_message-only (DM bucket) -> 2.
      countNotifications.mockResolvedValueOnce(1).mockResolvedValueOnce(2);

      await runDailyDigest(now);

      expect(countNotifications).toHaveBeenNthCalledWith(1, {
        where: { member_id: 'member-a', read_at: null, notification_type: { [Op.ne]: 'new_message' } },
      });
      expect(countNotifications).toHaveBeenNthCalledWith(2, {
        where: { member_id: 'member-a', read_at: null, notification_type: 'new_message' },
      });
      expect(sendCommunityDigestEmailMock).toHaveBeenCalledWith(
        expect.objectContaining({ unreadNotificationCount: 1, unreadDmCount: 2 })
      );
    });

    it('boundary: zero unread DM notifications still sends the digest with unreadDmCount 0', async () => {
      findAllMembers.mockResolvedValue([memberA]);
      findOrCreateDigestLog.mockResolvedValue([{ update: jest.fn() }, true]);
      countNotifications.mockResolvedValue(0);

      const result = await runDailyDigest(now);

      expect(result).toEqual({ sent: 1, skipped: 0, errors: 0 });
      expect(sendCommunityDigestEmailMock).toHaveBeenCalledWith(
        expect.objectContaining({ unreadDmCount: 0 })
      );
    });
  });

  it('idempotency (trust control): a member already digested today is skipped, not re-sent', async () => {
    findAllMembers.mockResolvedValue([memberA]);
    findOrCreateDigestLog.mockResolvedValue([{ update: jest.fn() }, false]);

    const result = await runDailyDigest(now);

    expect(result).toEqual({ sent: 0, skipped: 1, errors: 0 });
    expect(sendCommunityDigestEmailMock).not.toHaveBeenCalled();
  });

  it('idempotency: findOrCreate is keyed on (member_id, digest_date), per the trust control', async () => {
    findAllMembers.mockResolvedValue([memberA]);
    findOrCreateDigestLog.mockResolvedValue([{ update: jest.fn() }, true]);

    await runDailyDigest(now);

    expect(findOrCreateDigestLog).toHaveBeenCalledWith({
      where: { member_id: 'member-a', digest_date: '2026-07-14' },
      defaults: { member_id: 'member-a', digest_date: '2026-07-14' },
    });
  });

  it('happy path: processes multiple members independently, each with their own log row', async () => {
    findAllMembers.mockResolvedValue([memberA, memberB]);
    findOrCreateDigestLog
      .mockResolvedValueOnce([{ update: jest.fn() }, true])
      .mockResolvedValueOnce([{ update: jest.fn() }, false]);

    const result = await runDailyDigest(now);

    expect(result).toEqual({ sent: 1, skipped: 1, errors: 0 });
  });

  it('does not mail a member who paused notifications, even if the query returns them', async () => {
    // END TO END, not just the predicate. The query is narrowed too, but a
    // refactor can drop an include-where and no test would notice — so this
    // feeds an ineligible member straight into the batch and proves the send
    // still does not happen. This is the reported bug: notifications_paused_at
    // was set on 2026-09-28, honoured by every other sender, and ignored here
    // for three days.
    findAllMembers.mockResolvedValue([{
      ...memberA,
      enrollment: { ...memberA.enrollment, notifications_paused_at: new Date('2026-09-28T15:04:33Z') },
    }]);

    const result = await runDailyDigest(now);

    expect(result).toEqual({ sent: 0, skipped: 1, errors: 0 });
    expect(sendCommunityDigestEmailMock).not.toHaveBeenCalled();
    // No log row either: claiming one would assert a digest for somebody who
    // should never have been in the batch.
    expect(findOrCreateDigestLog).not.toHaveBeenCalled();
  });

  it('does not mail a member who has left', async () => {
    // 26 of the 29 wrongly mailed on 2026-10-01 were withdrawn.
    findAllMembers.mockResolvedValue([{
      ...memberA,
      enrollment: { ...memberA.enrollment, status: 'withdrawn' },
    }]);

    const result = await runDailyDigest(now);

    expect(result).toEqual({ sent: 0, skipped: 1, errors: 0 });
    expect(sendCommunityDigestEmailMock).not.toHaveBeenCalled();
  });

  it('asks the database for eligible members only, rather than filtering 315 rows in memory', async () => {
    findAllMembers.mockResolvedValue([]);

    await runDailyDigest(now);

    const include = (findAllMembers.mock.calls[0][0] as any).include[0];
    expect(include.required).toBe(true);
    expect(include.where).toEqual({ status: 'active', notifications_paused_at: null });
    // The columns the rule reads must actually be selected. Not selecting them
    // is how the original query made the mistake unobservable.
    expect(include.attributes).toEqual(expect.arrayContaining(['status', 'notifications_paused_at']));
  });

  it('boundary path: a member with no enrollment record is skipped, not errored', async () => {
    findAllMembers.mockResolvedValue([{ id: 'member-orphan', enrollment_id: 'enr-x', enrollment: null }]);

    const result = await runDailyDigest(now);

    expect(result).toEqual({ sent: 0, skipped: 1, errors: 0 });
    expect(findOrCreateDigestLog).not.toHaveBeenCalled();
  });

  it('failure path: an email-send failure for one member is recorded as an error and does not abort the batch', async () => {
    findAllMembers.mockResolvedValue([memberA, memberB]);
    findOrCreateDigestLog.mockResolvedValue([{ update: jest.fn() }, true]);
    sendCommunityDigestEmailMock.mockRejectedValueOnce(new Error('SMTP down')).mockResolvedValueOnce(undefined);

    const result = await runDailyDigest(now);

    expect(result).toEqual({ sent: 1, skipped: 0, errors: 1 });
  });

  it('boundary path: an empty member list is a clean no-op run', async () => {
    findAllMembers.mockResolvedValue([]);

    expect(await runDailyDigest(now)).toEqual({ sent: 0, skipped: 0, errors: 0 });
  });
});
