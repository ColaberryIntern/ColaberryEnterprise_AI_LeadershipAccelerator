/**
 * EP1.7 "no credential is ever sent by email": the colleague invite (sendOrgInviteEmail, used by the client
 * portal's Invite) rendered for real, transport mocked. Its only credential is the one-time sign-in link
 * (/portal/verify?token=...); it never contains a password, and the token appears only inside that link.
 */
jest.spyOn(console, 'log').mockImplementation(() => {});
jest.spyOn(console, 'warn').mockImplementation(() => {});
jest.spyOn(console, 'error').mockImplementation(() => {});

const mockEnv = {
  mandrillApiKey: 'not-a-real-key', smtpUser: '', smtpPass: '', smtpHost: 'smtp.example.com', smtpPort: 587,
  emailFrom: 'ali@colaberry.com', frontendUrl: 'https://enterprise.colaberry.ai', databaseUrl: 'postgres://localhost:5432/test', nodeEnv: 'test',
};
jest.mock('../../config/env', () => ({ env: mockEnv }));
const mockSendMail = jest.fn();
jest.mock('nodemailer', () => ({ __esModule: true, default: { createTransport: () => ({ sendMail: (...a: unknown[]) => mockSendMail(...a) }) } }));
jest.mock('../settingsService', () => ({
  getTestOverrides: jest.fn().mockResolvedValue({ enabled: false, email: '', phone: '' }),
  getSetting: jest.fn().mockResolvedValue('ali@colaberry.com'),
  getSettingUpdatedAt: jest.fn().mockImplementation(async () => new Date(Date.now() - 60_000)),
}));
jest.mock('../launchSafety', () => { const __m = ({ isKillSwitchActive: jest.fn().mockResolvedValue(false) }); return { ...__m, isKillSwitchActiveStrict: () => __m.isKillSwitchActive() }; });
jest.mock('../../config/featureFlags', () => ({ isDev: false }));
jest.mock('../email/idempotentSend', () => ({ sendOnce: jest.fn(), computeIdempotencyKey: jest.fn() }));
jest.mock('../communicationLogService', () => ({ logCommunication: jest.fn().mockResolvedValue({ id: 'log-1' }) }));

import { sendOrgInviteEmail } from '../emailService';

const TOKEN = 'invite-link-placeholder';

describe('EP1.7 the colleague invite carries a sign-in link, never a password', () => {
  it('only credential: the /portal/verify link; no password anywhere; the token appears only in that link', async () => {
    mockSendMail.mockResolvedValue({ messageId: 'm-1' });
    await sendOrgInviteEmail({ to: 'sam@client.test', fullName: 'Sam Okafor', orgName: 'Northline Glass', token: TOKEN });
    const mail = mockSendMail.mock.calls[mockSendMail.mock.calls.length - 1][0] as { html: string; text?: string; subject: string };
    const all = [mail.subject, mail.html, mail.text || ''].join('\n');
    expect(all).not.toMatch(/password|passcode|pass word/i);
    const link = `https://enterprise.colaberry.ai/portal/verify?token=${TOKEN}`;
    expect(mail.html).toContain(link);
    // Remove every occurrence of the link: no copy of the token may remain anywhere else.
    expect(all.split(link).join('')).not.toContain(TOKEN);
  });
});
