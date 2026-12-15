/**
 * W38: the business-account welcome, rendered for real (transport mocked).
 *
 * A /try registration is already signed in, so its button is the plain company page. An account
 * made at /demo-pilot is not, so its button is a sign-in link that lands on the company page, and
 * that email must never be redirected to a test mailbox (it is a login).
 */
jest.spyOn(console, 'log').mockImplementation(() => {});
jest.spyOn(console, 'warn').mockImplementation(() => {});
jest.spyOn(console, 'error').mockImplementation(() => {});

const mockEnv = {
  mandrillApiKey: 'test-key',
  smtpUser: '',
  smtpPass: '',
  smtpHost: 'smtp.example.com',
  smtpPort: 587,
  emailFrom: 'ali@colaberry.com',
  frontendUrl: 'https://enterprise.colaberry.ai',
  databaseUrl: 'postgres://u:p@localhost:5432/test',
  nodeEnv: 'test',
};
jest.mock('../../config/env', () => ({ env: mockEnv }));

const mockSendMail = jest.fn();
jest.mock('nodemailer', () => ({
  __esModule: true,
  default: { createTransport: () => ({ sendMail: (...a: unknown[]) => mockSendMail(...a) }) },
}));

const mockOverrides = jest.fn();
jest.mock('../settingsService', () => ({
  getTestOverrides: (...a: unknown[]) => mockOverrides(...a),
  getSetting: jest.fn().mockResolvedValue('ali@colaberry.com'),
  // Test mode is honoured only while fresh; a minute old is fresh.
  getSettingUpdatedAt: jest.fn().mockImplementation(async () => new Date(Date.now() - 60_000)),
}));
jest.mock('../launchSafety', () => { const __m = ({ isKillSwitchActive: jest.fn().mockResolvedValue(false) }); return { ...__m, isKillSwitchActiveStrict: () => __m.isKillSwitchActive() }; });
jest.mock('../../config/featureFlags', () => ({ isDev: false }));
jest.mock('../email/idempotentSend', () => ({ sendOnce: jest.fn(), computeIdempotencyKey: jest.fn() }));
jest.mock('../communicationLogService', () => ({ logCommunication: jest.fn().mockResolvedValue({ id: 'log-1' }) }));

import { sendOrgWelcomeEmail } from '../emailService';

const base = { to: 'dana@acme.test', fullName: 'Dana Reyes', orgName: 'Acme Co', hasRealCompanyName: true };
const sent = () => mockSendMail.mock.calls[mockSendMail.mock.calls.length - 1][0] as { to: string; html: string; subject: string };

beforeEach(() => {
  mockSendMail.mockReset();
  mockSendMail.mockResolvedValue({ messageId: 'm-1' });
  mockOverrides.mockReset();
  mockOverrides.mockResolvedValue({ enabled: false, email: '', phone: '' });
});

describe('sendOrgWelcomeEmail - the button', () => {
  it('with a sign-in token: a /portal/verify link that lands on the client dashboard (W45)', async () => {
    await sendOrgWelcomeEmail({ ...base, signInToken: 't-1' });
    expect(sent().html).toContain('https://enterprise.colaberry.ai/portal/verify?token=t-1&next=%2Fportal%2Fclient');
  });

  it('without one (the /try path): the plain company page, no sign-in link', async () => {
    await sendOrgWelcomeEmail(base);
    expect(sent().html).toContain('https://enterprise.colaberry.ai/portal/company');
    expect(sent().html).not.toContain('/portal/verify');
  });
});

describe('sendOrgWelcomeEmail - test mode', () => {
  beforeEach(() => mockOverrides.mockResolvedValue({ enabled: true, email: 'qa@colaberry.com', phone: '' }));

  it('a welcome carrying a sign-in link is never redirected: it goes to its owner', async () => {
    await sendOrgWelcomeEmail({ ...base, signInToken: 't-1' });
    expect(sent().to).toBe('dana@acme.test');
  });

  it('a welcome with no link is redirected as before', async () => {
    await sendOrgWelcomeEmail(base);
    expect(sent().to).toBe('qa@colaberry.com');
  });
});
