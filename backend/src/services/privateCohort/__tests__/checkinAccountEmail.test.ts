/** The check-in email: what it says, where its links go, and that it goes out once. */
const mockFindByPk = jest.fn();
jest.mock('../../../models', () => ({ Enrollment: { findByPk: (...a: unknown[]) => mockFindByPk(...a) } }));
const mockSendOnce = jest.fn();
jest.mock('../../email/idempotentSend', () => ({ sendOnce: (...a: unknown[]) => mockSendOnce(...a) }));
const mockMail = jest.fn();
jest.mock('../../emailService', () => ({
  guardedSendMail: (...a: unknown[]) => mockMail(...a),
  resolveEmailRecipient: async (to: string, subject: string) => ({ to, subject }),
  htmlToPlainText: (h: string) => h.replace(/<[^>]+>/g, ''),
  emailHeaders: () => ({}),
}));

import { buildCheckinAccountEmailHtml, CHECKIN_ACCOUNT_SUBJECT, sendCheckinAccountEmail } from '../checkinAccountEmail';

const SID = '11111111-1111-4111-8111-111111111111';
const INPUT = { enrollmentId: 'e-1', sessionId: SID, sessionTitle: 'Class 1' };
const enrollment = { id: 'e-1', full_name: 'Ana Ruiz', email: 'ana@x.com', portal_token: null, portal_token_expires_at: null, update: jest.fn() };

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(console, 'info').mockImplementation(() => undefined);
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
  mockFindByPk.mockResolvedValue(enrollment);
  mockMail.mockResolvedValue({ messageId: 'm1', accepted: ['ana@x.com'], envelope: { from: 'x@y.com' }, response: '250 ok' });
  mockSendOnce.mockImplementation(async (_id: unknown, send: () => Promise<{ ok: boolean; errorClass?: string }>) => {
    const r = await send();
    return r.ok ? { outcome: 'sent' } : { outcome: 'failed', errorClass: r.errorClass };
  });
});
afterEach(() => jest.restoreAllMocks());

it('links back to the class page and to the training, and is keyed to this class', async () => {
  expect(await sendCheckinAccountEmail(INPUT)).toBe('sent');
  expect(mockSendOnce.mock.calls[0][0]).toEqual({ recipient: 'ana@x.com', subject: CHECKIN_ACCOUNT_SUBJECT, businessEventId: `checkin-account-${SID}` });
  const html = mockMail.mock.calls[0][0].html as string;
  expect(html).toContain(`next=${encodeURIComponent(`/portal/class-checkin/${SID}`)}`);
  expect(html).toContain('/portal/login');
  expect(html).toContain('ana@x.com');
});
it('a blocked send is recorded as failed so it can be retried', async () => {
  mockMail.mockResolvedValue({ messageId: '', response: 'blocked_by_kill_switch', accepted: [] });
  expect(await sendCheckinAccountEmail(INPUT)).toBe('failed');
});
it('a second check-in does not mail again', async () => {
  mockSendOnce.mockResolvedValue({ outcome: 'skipped', reason: 'already_sent' });
  expect(await sendCheckinAccountEmail(INPUT)).toBe('skipped');
  expect(mockMail).not.toHaveBeenCalled();
});
it('never throws', async () => {
  mockFindByPk.mockRejectedValue(new Error('down'));
  expect(await sendCheckinAccountEmail(INPUT)).toBe('failed');
});
it('escapes the name and never says "free"', () => {
  const html = buildCheckinAccountEmailHtml({ fullName: '<b>Ana', email: 'a@x.com', sessionTitle: '<i>Class', classLink: 'https://h/a?b=1&c=2', trainingLink: 'https://h/t', loginLink: 'https://h/portal/login' });
  expect(html).not.toContain('<b>Ana');
  expect(html).not.toContain('<i>Class');
  expect(html).not.toMatch(/\bfree\b/i);
});
