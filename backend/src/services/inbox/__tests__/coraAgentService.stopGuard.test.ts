/**
 * Stop guard (X1/X2/X5): Cora's support-inbox auto-reply stops with the kill switch.
 *
 * Behaviour tests with mocks: the OpenAI call, the Gmail send and the dedup table
 * are doubles; the dedup double keeps real state (a Set of reserved thread keys),
 * so "a later run with the switch clear sends nothing held" is tested against the
 * same reservation the service actually reads.
 */
jest.mock('../../kbService', () => ({
  buildCoraSystemPromptFromDB: jest.fn().mockResolvedValue('system prompt'),
  getCourseBySlug: jest.fn().mockResolvedValue({ id: 'course-1' }),
}));
jest.mock('../inboxAuditService', () => ({ logAuditEvent: jest.fn() }));
jest.mock('../../alertService', () => ({ emitAlert: jest.fn().mockResolvedValue({ id: 'alert-1' }) }));
const mockReserved = new Set<string>();
jest.mock('../../../models/CoraReplyLog', () => ({
  findOrCreate: jest.fn(async ({ where }: { where: { thread_key: string } }) => {
    const created = !mockReserved.has(where.thread_key);
    mockReserved.add(where.thread_key);
    return [{ id: 'log-1' }, created];
  }),
}));
jest.mock('../../../models/InboxAuditLog', () => ({ count: jest.fn().mockResolvedValue(0) }));
jest.mock('../../automatedSendStop', () => require('../../__tests__/helpers/automatedSendStopDouble').automatedSendStopModule());

const mockCreate = jest.fn();
jest.mock('openai', () => jest.fn().mockImplementation(() => ({ chat: { completions: { create: mockCreate } } })));
const mockGmailSend = jest.fn().mockResolvedValue({ data: {} });
jest.mock('googleapis', () => ({
  google: {
    auth: { OAuth2: jest.fn().mockImplementation(() => ({ setCredentials: jest.fn() })) },
    gmail: jest.fn().mockReturnValue({ users: { messages: { send: mockGmailSend } } }),
  },
}));

import { handleCoraInquiry } from '../coraAgentService';
import CoraReplyLog from '../../../models/CoraReplyLog';
import { logAuditEvent } from '../inboxAuditService';
import { stopDouble, CLEAR, ON, UNREADABLE } from '../../__tests__/helpers/automatedSendStopDouble';

const email = {
  id: 'email-1',
  from_address: 'student@example.com',
  from_name: 'A Student',
  subject: 'Question about the program',
  body_text: 'Hi, I have a question.',
  provider: 'gmail',
  provider_message_id: 'msg-1',
  provider_thread_id: 'thread-1',
  headers: {},
};
const HELD = { archive: false, handoffReason: 'cora_skipped_kill_switch' };
const originalDryRun = process.env.CORA_DRY_RUN;
let warn: jest.SpyInstance;

function heldLines(): Array<{ event: string; context: Record<string, unknown> }> {
  return warn.mock.calls
    .map((c) => { try { return JSON.parse(String(c[0])); } catch { return null; } })
    .filter((l) => l && l.event === 'cora_reply.held_by_stop');
}

beforeEach(() => {
  jest.clearAllMocks();
  mockReserved.clear();
  stopDouble.reset();
  warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
  jest.spyOn(console, 'log').mockImplementation(() => {});
  process.env.CORA_DRY_RUN = 'false';
  process.env.GMAIL_REFRESH_TOKEN = 'test-refresh-token';
  process.env.GMAIL_CLIENT_ID = 'test-client-id';
  process.env.GMAIL_CLIENT_SECRET = 'test-client-secret';
  process.env.OPENAI_API_KEY = 'test-key';
  mockCreate.mockResolvedValue({
    choices: [{ message: { content: JSON.stringify({ subject: 'Re: Question', body: 'Here are the details.', needs_human: false }) } }],
  });
});

afterEach(() => { warn.mockRestore(); });
afterAll(() => { process.env.CORA_DRY_RUN = originalDryRun; });

describe('Cora auto-reply: kill-switch stop', () => {
  it('stop A on: no model call, no Gmail send, thread reserved, held for a human, and a later clear run sends 0', async () => {
    stopDouble.always(ON);
    const result = await handleCoraInquiry(email);

    expect(result).toEqual(HELD);
    expect(mockCreate).not.toHaveBeenCalled();
    expect(mockGmailSend).not.toHaveBeenCalled();
    expect(mockReserved.has('thread-1')).toBe(true);
    expect(logAuditEvent).toHaveBeenCalledWith(expect.objectContaining({
      action: 'cora_reply_skipped', new_state: 'INBOX', metadata: { reason: 'kill_switch', cause: 'flag_on', stage: 'A' },
    }));
    const lines = heldLines();
    expect(lines).toHaveLength(1);
    expect(lines[0].context).toEqual({ source: 'cora_reply', stage: 'A', cause: 'flag_on', email_id: 'email-1' });
    expect(JSON.stringify(lines[0])).not.toContain('student@example.com');

    // The switch clears; the same message reaches Cora again. Nothing held is released.
    stopDouble.always(CLEAR);
    const rerun = await handleCoraInquiry(email);
    expect(rerun).toEqual({ archive: true });
    expect(mockCreate).not.toHaveBeenCalled();
    expect(mockGmailSend).toHaveBeenCalledTimes(0);
  });

  it('stop A on: holds before the loop-guard audit row and the circuit breaker', async () => {
    stopDouble.always(ON);
    await handleCoraInquiry({ ...email, from_address: 'mailer-daemon@googlemail.com' });
    expect(logAuditEvent).toHaveBeenCalledTimes(1);
    expect(logAuditEvent).toHaveBeenCalledWith(expect.objectContaining({ metadata: expect.objectContaining({ reason: 'kill_switch' }) }));
  });

  it('stop A clear, stop B on: the reply is generated but not sent; the reservation stays, so a later clear run sends 0', async () => {
    stopDouble.sequence(CLEAR, ON);
    const result = await handleCoraInquiry(email);

    expect(result).toEqual(HELD);
    expect(mockCreate).toHaveBeenCalledTimes(1);
    expect(mockGmailSend).not.toHaveBeenCalled();
    expect(CoraReplyLog.findOrCreate).toHaveBeenCalledTimes(1);
    expect(logAuditEvent).toHaveBeenCalledWith(expect.objectContaining({ metadata: { reason: 'kill_switch', cause: 'flag_on', stage: 'B' } }));
    expect(logAuditEvent).not.toHaveBeenCalledWith(expect.objectContaining({ action: 'cora_reply_sent' }));
    expect(logAuditEvent).not.toHaveBeenCalledWith(expect.objectContaining({ action: 'cora_send_failed' }));
    expect(heldLines().map((l) => l.context.stage)).toEqual(['B']);

    stopDouble.always(CLEAR);
    await handleCoraInquiry(email);
    expect(mockGmailSend).toHaveBeenCalledTimes(0);
  });

  it('unreadable switch: held (fail closed)', async () => {
    stopDouble.always(UNREADABLE);
    const result = await handleCoraInquiry(email);

    expect(result).toEqual(HELD);
    expect(mockCreate).not.toHaveBeenCalled();
    expect(mockGmailSend).not.toHaveBeenCalled();
    expect(heldLines()[0].context.cause).toBe('unreadable');
  });

  it('a failed reservation write still holds the reply (no send) and is logged', async () => {
    stopDouble.always(ON);
    (CoraReplyLog.findOrCreate as jest.Mock).mockRejectedValueOnce(new Error('db down'));
    const err = jest.spyOn(console, 'error').mockImplementation(() => {});
    const result = await handleCoraInquiry(email);
    expect(result).toEqual(HELD);
    expect(mockGmailSend).not.toHaveBeenCalled();
    expect(err.mock.calls.some((c) => String(c[0]).includes('cora_reply.held_reservation_failed'))).toBe(true);
    err.mockRestore();
  });

  it('control: switch clear -> the reply is sent once, with both stops read', async () => {
    const result = await handleCoraInquiry(email);

    expect(result).toEqual({ archive: true });
    expect(mockGmailSend).toHaveBeenCalledTimes(1);
    expect(stopDouble.calls).toEqual(['cora_reply', 'cora_reply']);
    expect(heldLines()).toHaveLength(0);
  });
});
