/**
 * EP5.1: an Enterprise Client is welcomed to their AI project, not the training (Ali, 2026-12-04).
 *
 * The three emails a demo-pilot company's people get (welcome, colleague invite, sign-in link) are
 * rendered for real through their send functions (transport mocked). Each must: say it is their AI
 * project, land on /portal/client (which forwards to /ai-project), carry none of the training copy,
 * and stay a login that test mode never redirects. Everyone else keeps today's training emails.
 */
jest.spyOn(console, 'log').mockImplementation(() => {});
jest.spyOn(console, 'warn').mockImplementation(() => {});
jest.spyOn(console, 'error').mockImplementation(() => {});

const mockEnv = {
  mandrillApiKey: 'test-key', smtpUser: '', smtpPass: '', smtpHost: 'smtp.example.com', smtpPort: 587,
  emailFrom: 'ali@colaberry.com', frontendUrl: 'https://enterprise.colaberry.ai',
  databaseUrl: 'postgres://u:p@localhost:5432/test', nodeEnv: 'test',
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
  getSettingUpdatedAt: jest.fn().mockImplementation(async () => new Date(Date.now() - 60_000)),
}));
jest.mock('../launchSafety', () => ({ isKillSwitchActive: jest.fn().mockResolvedValue(false) }));
jest.mock('../../config/featureFlags', () => ({ isDev: false }));
jest.mock('../email/idempotentSend', () => ({ sendOnce: jest.fn(), computeIdempotencyKey: jest.fn() }));
jest.mock('../communicationLogService', () => ({ logCommunication: jest.fn().mockResolvedValue({ id: 'log-1' }) }));

/* eslint-disable import/first */
import { sendOrgWelcomeEmail, sendOrgInviteEmail, sendPortalMagicLink } from '../emailService';
import { buildEnterpriseWelcomeHtml, enterpriseWelcomeSubject, buildEnterpriseInviteHtml } from '../email/enterpriseClientEmails';
/* eslint-enable import/first */

const sent = () => mockSendMail.mock.calls[mockSendMail.mock.calls.length - 1][0] as { to: string; html: string; subject: string; text: string };
/** Training copy that must never reach an Enterprise Client (each was in the old emails). */
const TRAINING = ['$0', 'builder account', 'Builder learning track', 'Hands-on labs', 'readiness', 'Session schedule', 'Assignment submissions', '[Accelerator]', 'Activate My Account'];
const noTraining = (s: string) => { for (const t of TRAINING) expect(s).not.toContain(t); };
/** The words a reader sees: tags stripped, whitespace collapsed (the headline's accent phrase is its own span). */
const txt = (h: string) => h.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
/** Enterprise brand, not the training portal's (Ali, 2026-12-04: "this is enterprise branding for this website"). */
const enterpriseBrand = (h: string) => {
  expect(h).toContain('https://enterprise.colaberry.ai/colaberry-enterprise-lockup.png');
  expect(h).toContain('alt="Colaberry Enterprise"');
  expect(h).toContain('#2E6A86');
  expect(h).not.toContain('colaberry-horizontal.png');
  expect(h).not.toContain('#C20E1E');
  expect(h).not.toContain('#FB2832');
};

beforeEach(() => {
  mockSendMail.mockReset();
  mockSendMail.mockResolvedValue({ messageId: 'm-1' });
  mockOverrides.mockReset();
  mockOverrides.mockResolvedValue({ enabled: false, email: '', phone: '' });
});

describe('welcome (account made at /demo-pilot)', () => {
  const d = { to: 'dana@acme.test', fullName: 'Dana Reyes', orgName: 'Acme Builders', hasRealCompanyName: true, signInToken: 't-1' };

  it('welcomes them to their AI project and opens it', async () => {
    await sendOrgWelcomeEmail(d);
    expect(sent().subject).toBe('Acme Builders: welcome to your AI project');
    expect(txt(sent().html)).toContain('Dana, welcome to your AI project.');
    enterpriseBrand(sent().html);
    expect(sent().html).toContain('One place for the Acme Builders demo pilot with Colaberry');
    expect(sent().html).toContain('Open your AI project');
    expect(sent().html).toContain('https://enterprise.colaberry.ai/portal/verify?token=t-1&next=%2Fportal%2Fclient');
    expect(sent().html).toContain('Your meeting with Business Development / Forward Deployed Engineer');
    // Ali, 2026-12-04: clients are not told they meet Ali by name.
    expect(sent().html).not.toMatch(/meeting with Ali/);
    noTraining(sent().html);
    noTraining(sent().subject);
  });

  it('a /try business account (no sign-in token) keeps the training welcome', async () => {
    await sendOrgWelcomeEmail({ ...d, signInToken: undefined });
    expect(sent().subject).toBe('Acme Builders is set up on Colaberry');
    expect(sent().html).toContain('Open Your Company Workspace');
  });

  it('is a login, so test mode never redirects it', async () => {
    mockOverrides.mockResolvedValue({ enabled: true, email: 'qa@colaberry.com', phone: '' });
    await sendOrgWelcomeEmail(d);
    expect(sent().to).toBe('dana@acme.test');
  });
});

describe('colleague invite', () => {
  const d = { to: 'sam@acme.test', fullName: 'Sam', orgName: 'Acme Builders', token: 't-2' };

  it('an Enterprise Client colleague is invited to the AI project, by the inviter\'s name', async () => {
    await sendOrgInviteEmail({ ...d, enterprise: true, inviterName: 'Dana Reyes' });
    expect(sent().subject).toBe("You're invited to the Acme Builders AI project");
    expect(sent().html).toContain('Dana Reyes added you so you can follow the Acme Builders demo pilot');
    expect(sent().html).toContain('https://enterprise.colaberry.ai/portal/verify?token=t-2&next=%2Fportal%2Fclient');
    expect(sent().html).toContain('Open the AI project');
    expect(txt(sent().html)).toContain('You&#39;re invited to the Acme Builders AI project.');
    enterpriseBrand(sent().html);
    noTraining(sent().html);
  });

  it('with no inviter name it says "A colleague", never a blank', async () => {
    await sendOrgInviteEmail({ ...d, enterprise: true, inviterName: null });
    expect(sent().html).toContain('A colleague added you');
  });

  it('a training business account keeps the training invite', async () => {
    await sendOrgInviteEmail(d);
    expect(sent().subject).toBe("You're invited to join Acme Builders on Colaberry");
    expect(sent().html).toContain('Activate My Account');
    expect(sent().html).not.toContain('next=');
  });

  it('is a login, so test mode never redirects it', async () => {
    mockOverrides.mockResolvedValue({ enabled: true, email: 'qa@colaberry.com', phone: '' });
    await sendOrgInviteEmail({ ...d, enterprise: true });
    expect(sent().to).toBe('sam@acme.test');
  });
});

describe('sign-in link', () => {
  const d = { to: 'dana@acme.test', fullName: 'Dana Reyes', token: 't-3', cohortName: 'Free Access' };

  it('someone in an Enterprise Client company gets their AI project\'s sign-in email', async () => {
    await sendPortalMagicLink({ ...d, next: '/portal/client', enterpriseOrgName: 'Acme Builders' });
    expect(sent().subject).toBe('Your sign-in link for the Acme Builders AI project');
    expect(sent().html).toContain('It opens the Acme Builders AI project with Colaberry.');
    expect(txt(sent().html)).toContain('Dana, here is your sign-in link.');
    enterpriseBrand(sent().html);
    expect(sent().html).toContain('https://enterprise.colaberry.ai/portal/verify?token=t-3&next=%2Fportal%2Fclient');
    noTraining(sent().html);
    expect(sent().html).not.toContain('Free Access');
  });

  it('everyone else keeps the Accelerator portal email', async () => {
    await sendPortalMagicLink(d);
    expect(sent().subject).toBe('[Accelerator] Your Portal Access Link');
    expect(sent().html).toContain('Free Access');
  });
});

describe('the pure builders: boundaries', () => {
  it('a company typed with markup is escaped, never injected', () => {
    const html = buildEnterpriseInviteHtml({ fullName: 'x', orgName: '<script>alert(1)</script>', inviterName: '<b>Eve</b>' }, 'https://e/x');
    expect(html).not.toContain('<script>alert(1)');
    expect(html).not.toContain('<b>Eve</b>');
    expect(html).toContain('&lt;script&gt;');
  });

  it('an account named after the person (no company typed) says "your AI project", not their name', () => {
    const w = { fullName: 'Dana Reyes', orgName: 'Dana Reyes', hasRealCompanyName: false };
    expect(enterpriseWelcomeSubject(w)).toBe('Welcome to your AI project');
    const html = buildEnterpriseWelcomeHtml(w, 'https://e/x');
    expect(html).toContain('One place for your demo pilot');
    expect(html).not.toContain('the Dana Reyes');
  });

  it('a blank name greets "there"', () => {
    expect(buildEnterpriseWelcomeHtml({ fullName: '  ', orgName: 'Acme', hasRealCompanyName: true }, 'https://e/x').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')).toContain('there, welcome to your AI project.');
  });

  it('the same input renders the same email (pure)', () => {
    const w = { fullName: 'Dana', orgName: 'Acme', hasRealCompanyName: true };
    expect(buildEnterpriseWelcomeHtml(w, 'https://e/x')).toBe(buildEnterpriseWelcomeHtml(w, 'https://e/x'));
  });
});
