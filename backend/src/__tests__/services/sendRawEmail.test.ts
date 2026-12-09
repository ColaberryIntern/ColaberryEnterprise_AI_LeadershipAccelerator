/**
 * sendRawEmail — BC #10099862873 (P1, item 3): the EmailSendFn adapter that
 * lets the dormant incident-fanout email subscriber ride the existing
 * guarded/kill-switch-aware transport without knowing about Mandrill.
 */
jest.spyOn(console, 'log').mockImplementation(() => {});
jest.spyOn(console, 'warn').mockImplementation(() => {});
jest.spyOn(console, 'error').mockImplementation(() => {});

const mockEnv = {
  mandrillApiKey: 'test-key', // non-empty so the module builds a (mocked) transporter
  smtpUser: '',
  smtpPass: '',
  emailFrom: 'ali@colaberry.com',
};
jest.mock('../../config/env', () => ({ env: mockEnv }));

const mockSendMail = jest.fn();
jest.mock('nodemailer', () => ({
  __esModule: true,
  default: { createTransport: () => ({ sendMail: (...a: any[]) => mockSendMail(...a) }) },
}));

jest.mock('../../services/settingsService', () => ({
  getTestOverrides: jest.fn().mockResolvedValue({ enabled: false, email: '', phone: '' }),
  getSetting: jest.fn().mockResolvedValue(''),
}));

const mockKillSwitch = jest.fn().mockResolvedValue(false);
jest.mock('../../services/launchSafety', () => { const __m = ({ isKillSwitchActive: (...a: any[]) => mockKillSwitch(...a) }); return { ...__m, isKillSwitchActiveStrict: () => __m.isKillSwitchActive() }; });

import { sendRawEmail } from '../../services/emailService';

// Release 5: every caller names a purpose. `automated` is the one the kill switch blocks.
const baseInput = { to: ['ali@colaberry.com'], subject: 'Test', html: '<p>hi</p>', text: 'hi', purpose: 'automated' as const };

describe('sendRawEmail', () => {
  beforeEach(() => {
    mockSendMail.mockReset();
    mockKillSwitch.mockReset().mockResolvedValue(false);
  });

  it('happy path: sends via guardedSendMail and reports ok:true', async () => {
    mockSendMail.mockResolvedValue({ messageId: 'm1', accepted: ['ali@colaberry.com'], rejected: [] });

    const result = await sendRawEmail(baseInput);

    // messageId is part of the return now, not just a log line: the send ledger
    // has to persist which provider message a claim produced.
    expect(result).toEqual({ ok: true, messageId: 'm1' });
    expect(mockSendMail).toHaveBeenCalledTimes(1);
    expect(mockSendMail.mock.calls[0][0]).toEqual(
      expect.objectContaining({ to: 'ali@colaberry.com', subject: 'Test', html: '<p>hi</p>', text: 'hi' })
    );
  });

  it('defaults the sender to Cory when no from identity is supplied', async () => {
    mockSendMail.mockResolvedValue({ messageId: 'm3', accepted: [], rejected: [] });

    await sendRawEmail(baseInput);

    expect(mockSendMail.mock.calls[0][0].from).toBe('"Cory - AI Operations" <ali@colaberry.com>');
    expect(mockSendMail.mock.calls[0][0].replyTo).toBeUndefined();
  });

  it('an explicit from identity overrides the Cory default, so a personal note is not sent under an ops byline', async () => {
    mockSendMail.mockResolvedValue({ messageId: 'm4', accepted: [], rejected: [] });

    await sendRawEmail({
      ...baseInput,
      fromName: 'Ali Muwwakkil',
      fromEmail: 'ali@colaberry.com',
      replyTo: 'ali@colaberry.com',
      tag: 'student-unblock',
    });

    const sent = mockSendMail.mock.calls[0][0];
    expect(sent.from).toBe('"Ali Muwwakkil" <ali@colaberry.com>');
    expect(sent.replyTo).toBe('ali@colaberry.com');
    expect(sent.headers['X-MC-Tags']).toBe('student-unblock');
  });

  it('boundary: no recipients — returns ok:false without attempting a send', async () => {
    const result = await sendRawEmail({ ...baseInput, to: [] });

    expect(result).toEqual({ ok: false, error: 'No recipients' });
    expect(mockSendMail).not.toHaveBeenCalled();
  });

  it('failure path: a transport error is caught and reported, not thrown', async () => {
    mockSendMail.mockRejectedValue(new Error('Mandrill down'));

    const result = await sendRawEmail(baseInput);

    expect(result).toEqual({ ok: false, error: 'Mandrill down' });
  });

  it('failure path: a kill-switch-blocked send resolves (not throws) but must report ok:false, not a false success', async () => {
    mockKillSwitch.mockResolvedValue(true);

    const result = await sendRawEmail(baseInput);

    expect(result).toEqual({ ok: false, error: 'blocked by kill switch', errorClass: 'AutomatedSendBlocked' });
    expect(mockSendMail).not.toHaveBeenCalled(); // guardedSendMail short-circuits before the real transporter call
  });

  it('release 5 regression: an UNREADABLE switch blocks automated mail and is ok:false (prefix match, not exact)', async () => {
    mockKillSwitch.mockRejectedValue(new Error('settings db down'));

    const result = await sendRawEmail(baseInput);

    expect(result).toEqual({ ok: false, error: 'blocked by kill switch unreadable', errorClass: 'AutomatedSendBlocked' });
    expect(mockSendMail).not.toHaveBeenCalled();
  });

  it('release 5: a login purpose sends with the switch on and never reads it', async () => {
    mockKillSwitch.mockResolvedValue(true);
    mockSendMail.mockResolvedValue({ messageId: 'm5', accepted: [], rejected: [] });

    const result = await sendRawEmail({ ...baseInput, purpose: 'login' });

    expect(result).toEqual({ ok: true, messageId: 'm5' });
    expect(mockKillSwitch).not.toHaveBeenCalled();
  });

  it('multiple recipients are joined into a single To header', async () => {
    mockSendMail.mockResolvedValue({ messageId: 'm2', accepted: [], rejected: [] });

    await sendRawEmail({ ...baseInput, to: ['a@x.com', 'b@x.com'] });

    expect(mockSendMail.mock.calls[0][0].to).toBe('a@x.com, b@x.com');
  });
});
