const mockEnv: Record<string, unknown> = { mandrillApiKey: 'k', emailFrom: 'info@colaberry.com' };
const mockSendMail = jest.fn();
const mockResolve = jest.fn();

jest.mock('../../../config/env', () => ({ env: mockEnv }));
jest.mock('../../emailService', () => ({
  guardedSendMail: (...a: any[]) => mockSendMail(...a),
  resolveEmailRecipient: (...a: any[]) => mockResolve(...a),
  htmlToPlainText: (h: string) => h.replace(/<[^>]+>/g, ''),
  emailHeaders: (tag: string) => ({ 'X-Tag': tag }),
}));
jest.mock('../../automatedSendStop', () =>
  require('../../__tests__/helpers/automatedSendStopDouble').automatedSendStopModule());

import { FREE_WORD_RULE } from '../../content/bannedCopyRule';
import {
  EmailNotSent, REMINDER_SUBJECT, buildDemoReadyHtml, buildReminderHtml, DEMO_READY_SUBJECT, sendAliBrief, sendDemoReady, sendInterviewReminder,
} from '../enterpriseIntakeEmails';
import { stopDouble, ON, UNREADABLE } from '../../__tests__/helpers/automatedSendStopDouble';

describe('stop guard R4', () => {
  afterEach(() => stopDouble.reset());

  it.each([['flag on', ON], ['unreadable', UNREADABLE]])('%s: the client reminder throws AutomatedSendBlocked and nothing is sent', async (_l, v) => {
    stopDouble.always(v);
    await expect(sendInterviewReminder(DATA)).rejects.toMatchObject({ error_class: 'AutomatedSendBlocked' });
    expect(mockSendMail).not.toHaveBeenCalled();
  });

  it("Ali's brief goes to staff and is exempt", async () => {
    stopDouble.always(ON);
    await sendAliBrief('Meeting Monday: Acme', '<p>x</p>');
    expect(mockSendMail).toHaveBeenCalledTimes(1);
    // Release 5: the transport purpose agrees with R4's classification.
    expect(mockSendMail.mock.calls[0][1]).toBe('staff');
  });

  it('release 5: the client reminder goes out as automated', async () => {
    await sendInterviewReminder(DATA);
    expect(mockSendMail.mock.calls[0][1]).toBe('automated');
  });

  it.each([['flag on', ON], ['unreadable', UNREADABLE]])('%s: the demo-ready email (5-minute sweep) throws AutomatedSendBlocked and nothing is sent', async (_l, v) => {
    stopDouble.always(v);
    await expect(sendDemoReady({ to: 'pat@acme.com', fullName: 'Pat Doe', company: 'Acme', signInLink: 'https://enterprise.colaberry.ai/portal/verify?token=t' })).rejects.toMatchObject({ error_class: 'AutomatedSendBlocked' });
    expect(mockSendMail).not.toHaveBeenCalled();
  });

  it('release 5: the demo-ready email goes out as automated', async () => {
    await sendDemoReady({ to: 'pat@acme.com', fullName: 'Pat Doe', company: 'Acme', signInLink: 'https://enterprise.colaberry.ai/portal/verify?token=t' });
    expect(mockSendMail.mock.calls[0][1]).toBe('automated');
  });
});

const DATA = { to: 'pat@acme.com', fullName: 'Pat Doe', company: 'Acme <Co>', link: 'https://enterprise.colaberry.ai/demo-pilot?intake=x', meetingWhen: 'Monday, November 23 at 9:00 AM Central' };

beforeEach(() => {
  jest.clearAllMocks();
  mockEnv.mandrillApiKey = 'k';
  mockResolve.mockImplementation(async (to: string, subject: string) => ({ to, subject }));
  mockSendMail.mockResolvedValue({ messageId: 'm1', response: '250 ok' });
  jest.spyOn(console, 'log').mockImplementation(() => undefined);
});

describe('interview reminder', () => {
  it('carries the link, the meeting, escapes their text, and keeps the copy rules', () => {
    const html = buildReminderHtml(DATA);
    expect(html).toContain('Pat, it is time for your');
    expect(html).toContain('href="https://enterprise.colaberry.ai/demo-pilot?intake=x"');
    expect(html).toContain('Monday, November 23 at 9:00 AM Central');
    expect(html).toContain('Your meeting with our Business Development team');
    expect(html).not.toContain('Ali Muwwakkil');
    expect(html).toContain('Acme &lt;Co&gt;');
    expect(html).not.toMatch(new RegExp(`\\b${FREE_WORD_RULE.word}\\b`, 'i'));
    expect(html).not.toMatch(/[–—]/);
    expect(buildReminderHtml({ ...DATA, meetingWhen: null })).not.toContain('Your meeting with our Business Development team');
  });

  it('is never redirected (it carries their working link)', async () => {
    await sendInterviewReminder(DATA);
    expect(mockResolve).toHaveBeenCalledWith('pat@acme.com', REMINDER_SUBJECT, { neverRedirect: true });
    expect(mockSendMail.mock.calls[0][0]).toMatchObject({ to: 'pat@acme.com', subject: REMINDER_SUBJECT, from: '"Colaberry Enterprise AI" <info@colaberry.com>' });
  });

  it('throws when it did not send: no SMTP, kill switch, or transport error', async () => {
    mockEnv.mandrillApiKey = '';
    await expect(sendInterviewReminder(DATA)).rejects.toBeInstanceOf(EmailNotSent);
    mockEnv.mandrillApiKey = 'k';
    // Release 5: a kill-switch stub at the transport is the same hold as stop B, so it throws the
    // shared hold class (the caller restores claim and attempt), not EmailNotSent (a counted failure).
    mockSendMail.mockResolvedValue({ response: 'blocked_by_kill_switch' });
    await expect(sendInterviewReminder(DATA)).rejects.toMatchObject({ error_class: 'AutomatedSendBlocked' });
    mockSendMail.mockResolvedValue({ response: 'blocked_by_kill_switch_unreadable' });
    await expect(sendInterviewReminder(DATA)).rejects.toMatchObject({ error_class: 'AutomatedSendBlocked', cause_code: 'unreadable' });
    mockSendMail.mockResolvedValue({ response: 'blocked_by_dev_email_guard' });
    await expect(sendInterviewReminder(DATA)).rejects.toBeInstanceOf(EmailNotSent);
    mockSendMail.mockRejectedValue(new Error('ECONNRESET'));
    await expect(sendInterviewReminder(DATA)).rejects.toThrow('ECONNRESET');
  });
});

describe("Ali's brief", () => {
  it('goes to ali@colaberry.com and follows the normal test-mode redirect', async () => {
    await sendAliBrief('Meeting Monday: Acme', '<p>x</p>');
    expect(mockResolve).toHaveBeenCalledWith('ali@colaberry.com', 'Meeting Monday: Acme', { neverRedirect: false });
  });
});

describe('Demo ready (W50.2)', () => {
  const READY = { to: 'pat@acme.com', fullName: 'Pat Doe', company: 'Acme <Co>', signInLink: 'https://enterprise.colaberry.ai/portal/verify?token=t&next=%2Fportal%2Fclient' };

  it('carries the sign-in link, escapes their text, and keeps the copy rules', () => {
    const html = buildDemoReadyHtml(READY);
    expect(html).toContain('Pat, your demo is');
    expect(html).toContain('href="https://enterprise.colaberry.ai/portal/verify?token=t&amp;next=%2Fportal%2Fclient"');
    expect(html).toContain('Acme &lt;Co&gt;');
    // The demo is a presentation behind sign-in (Ali, 2026-12-10), never a working app to try.
    expect(html).toContain('opens in presentation view');
    expect(html).toContain('shown only inside your account');
    expect(html).not.toMatch(/working demo|try it/i);
    expect(html).not.toMatch(new RegExp(`\\b${FREE_WORD_RULE.word}\\b`, 'i'));
    expect(html).not.toMatch(/[–—]/);
  });

  // Ali, 2026-12-10: "No command center talk - just demo." Client emails never name it.
  it('talks about the demo only, never the Command Center', () => {
    expect(DEMO_READY_SUBJECT).toBe('Your demo is ready');
    expect(buildDemoReadyHtml(READY)).not.toMatch(/command\s*center/i);
    expect(buildReminderHtml(DATA)).not.toMatch(/command\s*center/i);
  });

  it('is never redirected (it carries a login)', async () => {
    await sendDemoReady(READY);
    expect(mockResolve).toHaveBeenCalledWith('pat@acme.com', 'Your demo is ready', { neverRedirect: true });
  });
});

// Ali, 2026-12-10: the ready email went out as a plain note with a red button, off the Enterprise
// brand the welcome, invite and sign-in emails use. Both client-facing intake emails must stay on it.
describe('Enterprise brand on the client intake emails', () => {
  const READY = { to: 'pat@acme.com', fullName: 'Pat Doe', company: 'Acme', signInLink: 'https://enterprise.colaberry.ai/portal/verify?token=t' };
  const cases: Array<[string, string]> = [
    ['ready (demo)', buildDemoReadyHtml(READY)],
    ['reminder', buildReminderHtml(DATA)],
    ['reminder (no meeting)', buildReminderHtml({ ...DATA, meetingWhen: null })],
  ];
  it.each(cases)('%s: Enterprise lockup, berry-blue button, never the training red', (_name, html) => {
    expect(html).toContain('colaberry-enterprise-lockup.png');
    expect(html).toMatch(/bgcolor="#2E6A86"/i);
    expect(html).not.toMatch(/#C20E1E|#FB2832/i);
    expect(html).toContain('Colaberry Enterprise AI');
    expect(html).not.toMatch(/[\u2013\u2014]/);
  });
});
