const findAll = jest.fn();
const sendTrainingWelcome = jest.fn();
const logCommunication = jest.fn();

jest.mock('../../../models', () => ({
  CommunicationLog: { findAll: (...a: unknown[]) => findAll(...a) },
}));
jest.mock('../../../config/env', () => ({
  env: {
    trainingWelcomeTokenTtlDays: 30,
    frontendUrl: 'https://enterprise.colaberry.ai',
    trainingWelcomeFromEmail: 'training@colaberry.com',
    trainingWelcomeFromName: 'Colaberry Training',
  },
}));
jest.mock('../../emailService', () => ({
  sendTrainingWelcome: (...a: unknown[]) => sendTrainingWelcome(...a),
}));
jest.mock('../../communicationLogService', () => ({
  logCommunication: (...a: unknown[]) => logCommunication(...a),
}));

import { Op } from 'sequelize';
import { sendPortalWelcome, alreadyWelcomed, WELCOME_EVENTS, FIRST_ASSIGNMENT_PATH } from '../sendPortalWelcome';
import { PROGRAM_VIDEO_ID } from '../../../data/week0ProgramVideoFirst';

/**
 * The welcome that `/api/portal/free-signup` never sent.
 *
 * WHAT THIS SUITE IS GUARDING, in order of how much it would cost to get wrong:
 *
 *  1. The send happens at all. That is the defect: 113 production signups over
 *     three days with zero communication_logs rows between them.
 *  2. It cannot happen TWICE. There is a recovery script that mails 110 real people
 *     and must be safe to re-run after a partial failure, so idempotency here is
 *     load-bearing rather than decorative.
 *  3. It fails CLOSED. If the idempotency guard cannot be evaluated, the send is
 *     refused. A missed welcome is fixed by re-running; a duplicate is not fixable.
 *  4. The token lands on the enrollment that was passed in, never one found by
 *     email. `enrollmentService` carries the comment about why: one person with
 *     several enrollments could otherwise be signed in to the wrong account.
 */

function enrollmentFake(overrides: Record<string, unknown> = {}) {
  const update = jest.fn().mockResolvedValue(undefined);
  return {
    enrollment: {
      id: 'enr-1',
      full_name: 'Dana Reyes',
      email: 'dana@example.com',
      update,
      ...overrides,
    },
    update,
  };
}

beforeEach(() => {
  findAll.mockReset();
  sendTrainingWelcome.mockReset();
  logCommunication.mockReset();
  findAll.mockResolvedValue([]);
  sendTrainingWelcome.mockResolvedValue({ sent: true, messageId: 'msg-1' });
  logCommunication.mockResolvedValue({ id: 1 });
});

describe('sendPortalWelcome - the send that was missing', () => {
  it('sends, and reports sent', async () => {
    const { enrollment } = enrollmentFake();
    const r = await sendPortalWelcome({ purpose: 'login', enrollment, leadId: 42 });

    expect(r).toEqual({ sent: true, skipped: false, reason: null, messageId: 'msg-1' });
    expect(sendTrainingWelcome).toHaveBeenCalledTimes(1);
    expect(sendTrainingWelcome.mock.calls[0][0]).toMatchObject({
      to: 'dana@example.com',
      fullName: 'Dana Reyes',
    });
  });

  it('mints the token on the enrollment it was GIVEN, and links it from the portal URL', async () => {
    const { enrollment, update } = enrollmentFake();
    await sendPortalWelcome({ purpose: 'login', enrollment });

    expect(update).toHaveBeenCalledTimes(1);
    const written = update.mock.calls[0][0] as Record<string, unknown>;
    expect(typeof written.portal_token).toBe('string');
    expect((written.portal_token as string).length).toBeGreaterThan(10);
    expect(written.portal_token_expires_at).toBeInstanceOf(Date);

    // The emailed link must carry the SAME token that was just persisted,
    // otherwise the mail is a login that cannot log anyone in.
    //
    // The `next` half was added by OH-4; this assertion used to end at the token.
    // Kept exact rather than loosened to a `toContain`, because the token and the
    // destination are the only two things in this URL and both matter.
    const link = (sendTrainingWelcome.mock.calls[0][0] as { portalLink: string }).portalLink;
    expect(link).toBe(
      `https://enterprise.colaberry.ai/portal/verify?token=${written.portal_token}`
      + `&next=${encodeURIComponent(FIRST_ASSIGNMENT_PATH)}`,
    );
  });

  it('records the outcome against the lead, so it is visible on the person', async () => {
    const { enrollment } = enrollmentFake();
    await sendPortalWelcome({ purpose: 'login', enrollment, leadId: 42 });

    expect(logCommunication).toHaveBeenCalledTimes(1);
    expect(logCommunication.mock.calls[0][0]).toMatchObject({
      lead_id: 42,
      status: 'sent',
      to_address: 'dana@example.com',
      provider_message_id: 'msg-1',
      metadata: { event: 'portal_welcome', enrollment_id: 'enr-1' },
    });
  });

  it('passes the recovery copy through when given', async () => {
    const { enrollment } = enrollmentFake();
    await sendPortalWelcome({ purpose: 'login',
      enrollment,
      subjectOverride: 'Your Colaberry sign-in link',
      intro: 'You created an account on 21 October and we never sent your link.',
    });

    expect(sendTrainingWelcome.mock.calls[0][0]).toMatchObject({
      subjectOverride: 'Your Colaberry sign-in link',
      intro: 'You created an account on 21 October and we never sent your link.',
    });
  });
});

describe('sendPortalWelcome - idempotency, which the recovery run depends on', () => {
  it('refuses when this address already has a sent welcome', async () => {
    findAll.mockResolvedValue([{ id: 7, metadata: { event: 'portal_welcome' } }]);
    const { enrollment, update } = enrollmentFake();

    const r = await sendPortalWelcome({ purpose: 'login', enrollment });

    expect(r).toEqual({
      sent: false, skipped: true, reason: 'already_welcomed', messageId: null,
    });
    expect(sendTrainingWelcome).not.toHaveBeenCalled();
    // No token churn either: a skipped welcome must not invalidate a link the
    // person may already be holding from the earlier send.
    expect(update).not.toHaveBeenCalled();
  });

  it('refuses across the OTHER door too, so the two cannot double-send', async () => {
    findAll.mockResolvedValue([{ id: 8, metadata: { event: 'open_house_welcome' } }]);
    const { enrollment } = enrollmentFake();

    const r = await sendPortalWelcome({ purpose: 'login', enrollment });

    expect(r.skipped).toBe(true);
    expect(sendTrainingWelcome).not.toHaveBeenCalled();
  });

  it('spans both event names, as a set rather than by luck of ordering', () => {
    expect([...WELCOME_EVENTS].sort()).toEqual(['open_house_welcome', 'portal_welcome']);
  });

  it('is NOT fooled by an unrelated email to the same address', async () => {
    // A password reset or a campaign send is not a welcome. Treating any prior
    // mail as a welcome would strand exactly the people this fix exists for.
    findAll.mockResolvedValue([{ id: 9, metadata: { event: 'campaign_step' } }]);
    const { enrollment } = enrollmentFake();

    const r = await sendPortalWelcome({ purpose: 'login', enrollment });

    expect(r.sent).toBe(true);
    expect(sendTrainingWelcome).toHaveBeenCalledTimes(1);
  });

  it('is not fooled by a row with no metadata at all', async () => {
    findAll.mockResolvedValue([{ id: 10, metadata: null }, { id: 11 }]);
    const { enrollment } = enrollmentFake();

    expect((await sendPortalWelcome({ purpose: 'login', enrollment })).sent).toBe(true);
  });

  it('only counts SENT rows, and matches the address case-insensitively, in SQL', async () => {
    const { enrollment } = enrollmentFake();
    await sendPortalWelcome({ purpose: 'login', enrollment });

    // Read through the real `Op.and` symbol. This assertion used to be
    // `toMatchObject({ where: { to_address, status } })`; C10.18 made the address match
    // case-insensitive via lower() on both sides, so the clause is now an AND of a
    // sequelize `where(fn('lower', col))` and the status. What the test is for has not
    // changed: the SENT-scoping is in the query, not applied in JS afterwards.
    const where: any = findAll.mock.calls[0][0].where;
    const and: any[] = where[Op.and];
    expect(and).toHaveLength(2);
    expect(and).toContainEqual({ status: 'sent' });

    // The lower() comparison carries the lowercased address as its value. Checked through
    // JSON rather than by shape, because the internals of a sequelize Where object are
    // not a contract and asserting on them would break on an upgrade.
    expect(JSON.stringify(and)).toContain('dana@example.com');
  });

  it('a capital letter cannot bypass the guard', async () => {
    // Two doors storing the same person under different casing was the one way this guard
    // could be walked past, and it is the reason for the lower() match.
    findAll.mockResolvedValue([{ id: 12, metadata: { event: 'portal_welcome' } }]);
    expect(await alreadyWelcomed('Dana@Example.COM')).toBe(true);
    expect(await alreadyWelcomed('  dana@example.com  ')).toBe(true);
    const where: any = findAll.mock.calls[findAll.mock.calls.length - 1][0].where;
    expect(JSON.stringify(where[Op.and])).toContain('dana@example.com');
  });

  it('an empty address is not treated as a match for everything', async () => {
    // Without the guard, lower('') would match any row whose to_address is blank, and the
    // caller would be told the person had already been welcomed.
    findAll.mockClear();
    for (const blank of ['', '   ', null, undefined]) {
      expect(await alreadyWelcomed(blank as any)).toBe(false);
    }
    expect(findAll).not.toHaveBeenCalled();
  });

  it('blockingEvents narrows the question, and defaults to the sign-in-link set', async () => {
    // The C10.18 change. A person who has had `open_house_welcome` must still be eligible
    // for a paid-member welcome, because that is a different thing being said, not a second
    // copy of the same greeting.
    findAll.mockResolvedValue([{ id: 12, metadata: { event: 'open_house_welcome' } }]);
    expect(await alreadyWelcomed('dana@example.com')).toBe(true);
    expect(await alreadyWelcomed('dana@example.com', ['paid_member_welcome'])).toBe(false);

    findAll.mockResolvedValue([{ id: 13, metadata: { event: 'paid_member_welcome' } }]);
    expect(await alreadyWelcomed('dana@example.com', ['paid_member_welcome'])).toBe(true);
    // And the sign-in-link doors are blind to it, so a paid welcome never suppresses one.
    expect(await alreadyWelcomed('dana@example.com')).toBe(false);
  });

  it('the paid event is deliberately NOT in WELCOME_EVENTS', async () => {
    // If someone "tidies" it in, every paying ex-Explorer stops getting their welcome and
    // nothing fails loudly. This is the assertion that catches that edit.
    expect([...WELCOME_EVENTS]).toEqual(['portal_welcome', 'open_house_welcome']);
    expect([...WELCOME_EVENTS]).not.toContain('paid_member_welcome');
  });

  it('alreadyWelcomed is exported and answers the same question directly', async () => {
    findAll.mockResolvedValue([{ id: 12, metadata: { event: 'portal_welcome' } }]);
    expect(await alreadyWelcomed('dana@example.com')).toBe(true);

    findAll.mockResolvedValue([]);
    expect(await alreadyWelcomed('dana@example.com')).toBe(false);
  });
});

describe('sendPortalWelcome - the per-caller event name', () => {
  it('defaults to portal_welcome', async () => {
    const { enrollment } = enrollmentFake();
    await sendPortalWelcome({ purpose: 'login', enrollment });

    expect((logCommunication.mock.calls[0][0] as { metadata: { event: string } }).metadata.event)
      .toBe('portal_welcome');
  });

  it('writes the caller\'s event when given, so a migrating door keeps its history', async () => {
    const { enrollment } = enrollmentFake();
    await sendPortalWelcome({ purpose: 'login', enrollment, event: 'open_house_welcome' });

    expect((logCommunication.mock.calls[0][0] as { metadata: { event: string } }).metadata.event)
      .toBe('open_house_welcome');
  });

  it('STILL READS BOTH NAMES when deciding to send, whatever it writes', async () => {
    // The asymmetry that makes the guard work. If the read were scoped to the
    // caller's own event, two doors could each welcome the same person once -
    // which is precisely the defect the open-house door is being migrated to fix.
    findAll.mockResolvedValue([{ id: 20, metadata: { event: 'portal_welcome' } }]);
    const { enrollment } = enrollmentFake();

    const r = await sendPortalWelcome({ purpose: 'login', enrollment, event: 'open_house_welcome' });

    expect(r.skipped).toBe(true);
    expect(sendTrainingWelcome).not.toHaveBeenCalled();
  });

  it('and the converse: a prior open-house welcome blocks a portal send', async () => {
    findAll.mockResolvedValue([{ id: 21, metadata: { event: 'open_house_welcome' } }]);
    const { enrollment } = enrollmentFake();

    const r = await sendPortalWelcome({ purpose: 'login', enrollment, event: 'portal_welcome' });

    expect(r.skipped).toBe(true);
    expect(sendTrainingWelcome).not.toHaveBeenCalled();
  });
});

describe('sendPortalWelcome - failure paths', () => {
  it('FAILS CLOSED: an unevaluable guard refuses the send rather than risking a double', async () => {
    findAll.mockRejectedValue(new Error('db gone'));
    const { enrollment } = enrollmentFake();

    const r = await sendPortalWelcome({ purpose: 'login', enrollment });

    expect(r).toEqual({
      sent: false, skipped: true, reason: 'idempotency_check_failed', messageId: null,
    });
    expect(sendTrainingWelcome).not.toHaveBeenCalled();
  });

  it('logs a FAILED row when the transport reports not-sent', async () => {
    sendTrainingWelcome.mockResolvedValue({ sent: false });
    const { enrollment } = enrollmentFake();

    const r = await sendPortalWelcome({ purpose: 'login', enrollment });

    expect(r.sent).toBe(false);
    expect(r.skipped).toBe(false);
    expect(logCommunication.mock.calls[0][0]).toMatchObject({
      status: 'failed',
      error_message: 'welcome email not sent (kill switch active or SMTP unconfigured)',
    });
  });

  it('never throws when the transport throws, and still records the failure', async () => {
    sendTrainingWelcome.mockRejectedValue(new Error('smtp exploded'));
    const { enrollment } = enrollmentFake();

    const r = await sendPortalWelcome({ purpose: 'login', enrollment });

    expect(r.sent).toBe(false);
    expect(r.reason).toBe('smtp exploded');
    expect(logCommunication.mock.calls[0][0]).toMatchObject({ status: 'failed' });
  });

  it('never throws when the LOG write throws: a signup must not fail over bookkeeping', async () => {
    logCommunication.mockRejectedValue(new Error('log gone'));
    const { enrollment } = enrollmentFake();

    const r = await sendPortalWelcome({ purpose: 'login', enrollment });

    // The mail did go out, and that is what the caller is told.
    expect(r.sent).toBe(true);
  });
});

/**
 * OH-4: where the sign-in link lands.
 *
 * Ali, 2026-11-10: "a link to login which would take them to their 1st
 * assignment which is my AI video." The link used to drop everyone on
 * /portal/today and leave them to find it.
 *
 * The sanitizer is the interesting part. `safeNextPath` rejects query strings on
 * purpose, so the portal's own auto-open link (/portal/today?stay=1&first=1)
 * could not survive the round trip without widening a sanitizer that guards an
 * emailed redirect. The path-only card route needs no such change - and because
 * the value still goes THROUGH the sanitizer, a bad one degrades to the old
 * behavior instead of producing a broken link.
 */
const linkOf = (): string =>
  (sendTrainingWelcome.mock.calls[0][0] as { portalLink: string }).portalLink;

describe('sendPortalWelcome - where the link lands (OH-4)', () => {
  it('sends a new account to the first assignment by default', async () => {
    const { enrollment } = enrollmentFake();
    await sendPortalWelcome({ purpose: 'login', enrollment });
    expect(linkOf()).toContain(`&next=${encodeURIComponent(FIRST_ASSIGNMENT_PATH)}`);
  });

  it('points at the program video card, by the id that defines it', async () => {
    // Imported rather than written out, so replacing the video moves this link
    // with it instead of leaving a stale uuid in an email.
    expect(FIRST_ASSIGNMENT_PATH).toBe(`/portal/runtime/${PROGRAM_VIDEO_ID}`);
    const { enrollment } = enrollmentFake();
    await sendPortalWelcome({ purpose: 'login', enrollment });
    expect(linkOf()).toContain(encodeURIComponent(PROGRAM_VIDEO_ID));
  });

  it('survives the sanitizer that rejects query strings', async () => {
    // The whole reason for the card route. If this path ever grows a "?", this
    // assertion fails rather than the destination silently disappearing.
    const { safeNextPath } = require('../../../utils/safeNextPath');
    expect(safeNextPath(FIRST_ASSIGNMENT_PATH)).toBe(FIRST_ASSIGNMENT_PATH);
    expect(safeNextPath('/portal/today?stay=1&first=1')).toBeNull();
  });

  it('honors an explicit destination over the default', async () => {
    const { enrollment } = enrollmentFake();
    await sendPortalWelcome({ purpose: 'login', enrollment, next: '/portal/class-checkin/abc-123' });
    expect(linkOf()).toContain(`&next=${encodeURIComponent('/portal/class-checkin/abc-123')}`);
    expect(linkOf()).not.toContain(PROGRAM_VIDEO_ID);
  });

  it('treats an explicit null as "the dashboard, on purpose"', async () => {
    // A recovery mail to someone who has used the product for weeks should not
    // reopen the welcome video. `null` is distinct from omitting the field.
    const { enrollment } = enrollmentFake();
    await sendPortalWelcome({ purpose: 'login', enrollment, next: null });
    expect(linkOf()).not.toContain('&next=');
  });

  it('ignores an unsafe destination rather than emailing it', async () => {
    for (const hostile of [
      'https://evil.example.com/steal',
      '//evil.example.com',
      '/portal/../../admin',
      'javascript:alert(1)',
      '/admin/settings',
    ]) {
      sendTrainingWelcome.mockClear();
      const { enrollment } = enrollmentFake();
      await sendPortalWelcome({ purpose: 'login', enrollment, next: hostile });
      const link = linkOf();
      expect(link).not.toContain('&next=');
      // Still a working sign-in link - a rejected destination is ignored, not fatal.
      expect(link).toContain('/portal/verify?token=');
    }
  });
});
