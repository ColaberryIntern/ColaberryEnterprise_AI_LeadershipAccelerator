/**
 * Release 5 (stop guard): the real guardedSendMail, by purpose.
 *
 * Login and billing mail keep working while automated contact is stopped (rule 2), even when the
 * switch cannot be read; automated mail is blocked in both cases (rules 1 and 3). The stub a block
 * returns can never be mistaken for a delivery.
 */
jest.spyOn(console, 'log').mockImplementation(() => {});
const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
jest.spyOn(console, 'error').mockImplementation(() => {});

const mockSendMail = jest.fn();
jest.mock('nodemailer', () => ({
  __esModule: true,
  default: { createTransport: () => ({ sendMail: (...a: unknown[]) => mockSendMail(...a) }) },
}));
jest.mock('../../config/env', () => ({
  env: { mandrillApiKey: 'test-key', smtpUser: '', smtpPass: '', emailFrom: 'sender@example.test', frontendUrl: 'https://app.example.test',
    trainingWelcomeFromName: 'Colaberry', trainingWelcomeFromEmail: 'sender@example.test' },
}));
jest.mock('../../services/settingsService', () => ({
  getTestOverrides: jest.fn().mockResolvedValue({ enabled: false, email: '', phone: '' }),
  getSetting: jest.fn().mockResolvedValue(null),
  setSetting: jest.fn(),
  getSettingUpdatedAt: jest.fn().mockResolvedValue(null),
}));
const mockStrict = jest.fn();
const mockLenient = jest.fn().mockResolvedValue(false);
jest.mock('../../services/launchSafety', () => ({
  isKillSwitchActive: (...a: unknown[]) => mockLenient(...a),
  isKillSwitchActiveStrict: (...a: unknown[]) => mockStrict(...a),
}));
jest.mock('../../services/communicationLogService', () => ({ logCommunication: jest.fn().mockResolvedValue({}) }));

import * as emailService from '../../services/emailService';
import { INTERNAL_EMAIL_DOMAINS, type EmailPurpose } from '../../services/email/emailPurpose';
import { readSendOutcome } from '../../services/email/sendOutcome';

const OUTSIDE = 'pat@example.test';
// Built from the policy constant so no internal address is written into the (public) repo.
const INTERNAL = `ops@${INTERNAL_EMAIL_DOMAINS[0]}`;
type Flag = 'on' | 'off' | 'unreadable';
function setFlag(f: Flag): void {
  mockStrict.mockReset();
  if (f === 'unreadable') mockStrict.mockRejectedValue(new Error('db down'));
  else mockStrict.mockResolvedValue(f === 'on');
}

beforeEach(() => {
  mockSendMail.mockReset().mockResolvedValue({ messageId: 'm1', accepted: [OUTSIDE], rejected: [], response: '250 ok', envelope: { from: 'sender@example.test', to: [OUTSIDE] } });
  warn.mockClear();
  setFlag('off');
});

describe('guardedSendMail by purpose', () => {
  const cases: [EmailPurpose, Flag, boolean, string | null][] = [
    ['automated', 'off', true, null],
    ['automated', 'on', false, 'blocked_by_kill_switch'],
    ['automated', 'unreadable', false, 'blocked_by_kill_switch_unreadable'],
    ...(['login', 'security', 'billing'] as EmailPurpose[]).flatMap((p) =>
      (['off', 'on', 'unreadable'] as Flag[]).map((f) => [p, f, true, null] as [EmailPurpose, Flag, boolean, string | null])),
  ];
  it.each(cases)('%s with the flag %s: sent=%s', async (purpose, flag, sent, response) => {
    setFlag(flag);
    const info = await emailService.guardedSendMail({ to: OUTSIDE, from: 'sender@example.test', subject: 's', text: 't' }, purpose);
    expect(mockSendMail).toHaveBeenCalledTimes(sent ? 1 : 0);
    if (!sent) {
      expect(info.response).toBe(response);
      expect(info.messageId).toBe('');
      expect(info.accepted).toEqual([]);
      expect(readSendOutcome(info).delivered).toBe(false);
      const line = warn.mock.calls.map((c) => String(c[0])).find((l) => l.includes('email.blocked_by_kill_switch'));
      expect(JSON.parse(line as string).context).toEqual(expect.objectContaining({ purpose, cause: flag === 'on' ? 'flag_on' : 'unreadable' }));
    }
    // The lenient reader is gone from the email path.
    expect(mockLenient).not.toHaveBeenCalled();
  });

  it('staff to an internal address sends with the flag on; to an outside address it is held (D13)', async () => {
    setFlag('on');
    await emailService.guardedSendMail({ to: INTERNAL, from: 'sender@example.test', subject: 's', text: 't' }, 'staff');
    expect(mockSendMail).toHaveBeenCalledTimes(1);
    const held = await emailService.guardedSendMail({ to: [INTERNAL, OUTSIDE], from: 'sender@example.test', subject: 's', text: 't' }, 'staff');
    expect(mockSendMail).toHaveBeenCalledTimes(1);
    expect(held.response).toBe('blocked_by_kill_switch');
  });
});

describe('named senders keep their purpose', () => {
  const login: [string, () => Promise<unknown>][] = [
    ['sendPortalMagicLink', () => emailService.sendPortalMagicLink({ to: OUTSIDE, fullName: 'Pat Lee', token: 't', cohortName: 'C1' })],
    ['sendSponsorMagicLink', () => emailService.sendSponsorMagicLink({ to: OUTSIDE, contactName: 'Pat', companyName: 'Acme', token: 't' })],
    ['sendDeliveryClientMagicLink', () => emailService.sendDeliveryClientMagicLink({ to: OUTSIDE, token: 't' })],
    ['sendOrgInviteEmail', () => emailService.sendOrgInviteEmail({ to: OUTSIDE, fullName: 'Pat Lee', orgName: 'Acme', token: 't' })],
    ['sendEnterpriseClientLink', () => emailService.sendEnterpriseClientLink({ to: OUTSIDE, fullName: 'Pat Lee', company: 'Acme', link: 'https://app.example.test/x' })],
    ['sendTrainingWelcome (login)', () => emailService.sendTrainingWelcome({ to: OUTSIDE, fullName: 'Pat Lee', portalLink: 'https://app.example.test/portal/verify?token=t', purpose: 'login' })],
    ['sendRawEmail (login)', () => emailService.sendRawEmail({ to: [OUTSIDE], subject: 's', html: '<p>h</p>', text: 'h', purpose: 'login' })],
  ];
  const billing: [string, () => Promise<unknown>][] = [
    ['sendInvoiceRequestConfirmation', () => emailService.sendInvoiceRequestConfirmation({ to: OUTSIDE, fullName: 'Pat Lee', cohortName: 'C1', startDate: '2026-12-01', coreDay: 'Mon', coreTime: '6pm' })],
    ['sendEnrollmentConfirmation (D11)', () => emailService.sendEnrollmentConfirmation({ to: OUTSIDE, fullName: 'Pat Lee', cohortName: 'C1', startDate: '2026-12-01', coreDay: 'Mon', coreTime: '6pm' })],
  ];
  it.each([...login, ...billing].flatMap(([n, run]) => (['on', 'unreadable'] as Flag[]).map((f) => [n, f, run] as const)))(
    '%s still sends with the flag %s, without reading it', async (_name, flag, run) => {
      setFlag(flag);
      await run();
      expect(mockSendMail).toHaveBeenCalledTimes(1);
      expect(mockStrict).not.toHaveBeenCalled();
    });

  const automated: [string, () => Promise<unknown>][] = [
    ['sendTrainingWelcome (automated sweep)', () => emailService.sendTrainingWelcome({ to: OUTSIDE, fullName: 'Pat Lee', portalLink: 'https://app.example.test/portal/verify?token=t', purpose: 'automated' })],
    ['sendPreRenderedEmail', () => emailService.sendPreRenderedEmail({ to: OUTSIDE, subject: 's', html: '<p>h</p>' })],
    ['sendOrgWelcomeEmail without a sign-in token', () => emailService.sendOrgWelcomeEmail({ to: OUTSIDE, fullName: 'Pat Lee', orgName: 'Acme' } as never)],
  ];
  it.each(automated.flatMap(([n, run]) => (['on', 'unreadable'] as Flag[]).map((f) => [n, f, run] as const)))(
    '%s is held with the flag %s', async (_name, flag, run) => {
      setFlag(flag);
      await run().catch(() => undefined);
      expect(mockSendMail).not.toHaveBeenCalled();
    });

  it('sendOrgWelcomeEmail WITH a sign-in token is a login and sends during a stop', async () => {
    setFlag('on');
    await emailService.sendOrgWelcomeEmail({ to: OUTSIDE, fullName: 'Pat Lee', orgName: 'Acme', signInToken: 'tok' } as never);
    expect(mockSendMail).toHaveBeenCalledTimes(1);
  });
});

describe('recorded-as-sent fixes inside emailService', () => {
  it.each(['on', 'unreadable'] as Flag[])('B1: sendPreRenderedEmail with the flag %s is ok:false AutomatedSendBlocked', async (flag) => {
    setFlag(flag);
    const r = await emailService.sendPreRenderedEmail({ to: OUTSIDE, subject: 's', html: '<p>h</p>' });
    expect(r).toMatchObject({ ok: false, errorClass: 'AutomatedSendBlocked' });
  });

  it('B1: the dev-guard stub is not a send either', async () => {
    mockSendMail.mockResolvedValue({ messageId: '', response: 'blocked_by_dev_email_guard' });
    const r = await emailService.sendPreRenderedEmail({ to: OUTSIDE, subject: 's', html: '<p>h</p>' });
    expect(r).toMatchObject({ ok: false, errorClass: 'SendBlocked' });
  });

  it.each([
    ['sendInterestEmail', () => emailService.sendInterestEmail({ to: OUTSIDE, fullName: 'Pat Lee' })],
    ['sendExecutiveOverviewEmail', () => emailService.sendExecutiveOverviewEmail({ to: OUTSIDE, fullName: 'Pat Lee' })],
  ])('B8: %s throws the hold class when blocked, so its caller cannot log success', async (_n, run) => {
    setFlag('on');
    await expect(run()).rejects.toMatchObject({ error_class: 'AutomatedSendBlocked' });
    setFlag('off');
    await expect(run()).resolves.toEqual(expect.any(String));
  });

  it('B9: sendAdmissionsDocument is refused (kill_switch), never sent with an empty id', async () => {
    setFlag('on');
    const out = await emailService.sendAdmissionsDocument({ to: OUTSIDE, name: 'Pat', documentType: 'brochure', documentUrl: 'https://app.example.test/doc.pdf' } as never);
    expect(out).toEqual({ outcome: 'refused', reason: 'kill_switch' });
  });
});

describe('sendRawEmail reads every block by prefix', () => {
  it.each<[Flag, string]>([['on', 'blocked by kill switch'], ['unreadable', 'blocked by kill switch unreadable']])(
    'automated, flag %s -> ok:false, AutomatedSendBlocked', async (flag, error) => {
      setFlag(flag);
      const r = await emailService.sendRawEmail({ to: [OUTSIDE], subject: 's', html: '<p>h</p>', text: 'h', purpose: 'automated' });
      expect(r).toEqual({ ok: false, error, errorClass: 'AutomatedSendBlocked' });
    });

  it('a future blocked_by_* response is still ok:false (prefix, not exact match)', async () => {
    mockSendMail.mockResolvedValue({ messageId: '', response: 'blocked_by_some_new_guard', accepted: [], rejected: [OUTSIDE] });
    const r = await emailService.sendRawEmail({ to: [OUTSIDE], subject: 's', html: '<p>h</p>', text: 'h', purpose: 'login' });
    expect(r.ok).toBe(false);
    expect(r.errorClass).toBeUndefined();
  });
});
