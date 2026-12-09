/**
 * OH1h (T2) + agent comms (2026-11-22) - delivering reply rows.
 *  - A Maya campaign reply ('maya_reply:') and an agent reply ('agent_reply:<slug>:') go out AS THE
 *    AGENT: From "Maya" <maya@colaberry.com>, Reply-To maya@reply.colaberry.ai, recorded with
 *    agent_name for the agent dashboard.
 *  - A Maya campaign reply whose identity cannot be resolved falls back to the old sender with her
 *    reply-to; an agent reply with no identity is refused (no other sender exists for it).
 *  - A message Maya SENT ('maya_email:') carries her reply-to too, as of 2026-12-02. It did not,
 *    so answers to it went to the unwatched info@ mailbox.
 *  - A row that is not Maya's ('send_document', 'gov-proposal-studio-self-heal') still carries no
 *    reply-to and no record.
 */
const mockSend = jest.fn();
const mockAgentSend = jest.fn();
const mockLogComm = jest.fn();
const mockActivity = jest.fn();
const mockIdentityForSlug = jest.fn();
const mockResolveIdentity = jest.fn();
jest.mock('../../../config/env', () => ({ env: { mandrillInboundDomain: 'reply.colaberry.ai' } }));
jest.mock('../../emailService', () => ({ sendPreRenderedEmail: (...a: unknown[]) => mockSend(...a) }));
jest.mock('../../agents/email/agentEmailTransport', () => ({ sendAgentEmail: (...a: unknown[]) => mockAgentSend(...a) }));
jest.mock('../../agents/email/agentEmailIdentity', () => ({
  identityForSlug: (...a: unknown[]) => mockIdentityForSlug(...a),
  resolveAgentEmailIdentity: (...a: unknown[]) => mockResolveIdentity(...a),
}));
// A real mockLedger: the second call with the same businessEventId is 'skipped' (already sent), like the
// UNIQUE index in Postgres.
const mockLedger = new Set<string>();
jest.mock('../../email/idempotentSend', () => ({
  sendOnce: async (k: { businessEventId: string }, fn: () => Promise<{ ok: boolean; messageId?: string }>) => {
    if (mockLedger.has(k.businessEventId)) return { outcome: 'skipped' };
    const r = await fn();
    if (r.ok) mockLedger.add(k.businessEventId);
    return r.ok ? { outcome: 'sent', messageId: r.messageId } : { outcome: 'failed', errorClass: (r as any).errorClass || 'X', error: (r as any).error || 'no' };
  },
}));
jest.mock('../../communicationLogService', () => ({ logCommunication: (...a: unknown[]) => mockLogComm(...a) }));
jest.mock('../../activityService', () => ({ logActivity: (...a: unknown[]) => mockActivity(...a) }));
jest.mock('../../automatedSendStop', () => require('../../__tests__/helpers/automatedSendStopDouble').automatedSendStopModule());

import { deliverOutboundRow, isMayaReplyRow } from '../mayaOutboundDelivery';
import { stopDouble, ON, UNREADABLE } from '../../__tests__/helpers/automatedSendStopDouble';

const MAYA = { agentName: 'Maya', slug: 'maya', displayName: 'Maya', fromAddress: 'maya@colaberry.com', fromHeader: '"Maya" <maya@colaberry.com>', replyTo: 'maya@reply.colaberry.ai' };
const base = {
  id: 'row-1', channel: 'email', recipient_address: 'sam@example.com', subject: 'Re: See you Thursday',
  body: '<p>Yes, it is recorded.</p>', correlation_id: 'c-1', decided_by: 'ali@colaberry.com',
};

beforeEach(() => {
  jest.clearAllMocks();
  stopDouble.reset();
  mockLedger.clear();
  mockSend.mockResolvedValue({ ok: true, messageId: 'mid-old' });
  mockAgentSend.mockResolvedValue({ ok: true, messageId: 'mid-1' });
  mockLogComm.mockResolvedValue({});
  mockActivity.mockResolvedValue({});
  mockResolveIdentity.mockResolvedValue(MAYA);
  mockIdentityForSlug.mockResolvedValue(MAYA);
});

it('stop guard B: switch on -> AutomatedSendBlocked thrown before the provider; nothing sent or recorded', async () => {
  stopDouble.always(ON);
  const row = { ...base, composed_by: 'maya_reply:7', recipient_ref: 'lead:7' } as any;
  await expect(deliverOutboundRow(row)).rejects.toMatchObject({ error_class: 'AutomatedSendBlocked' });
  expect(mockAgentSend).not.toHaveBeenCalled();
  expect(mockSend).not.toHaveBeenCalled();
  expect(mockLogComm).not.toHaveBeenCalled();
  expect(mockLedger.size).toBe(0);
});

it('stop guard B: an unreadable switch blocks a non-Maya row too', async () => {
  stopDouble.always(UNREADABLE);
  await expect(deliverOutboundRow({ ...base, composed_by: 'send_document', recipient_ref: 'lead:7' } as any))
    .rejects.toMatchObject({ error_class: 'AutomatedSendBlocked' });
  expect(mockSend).not.toHaveBeenCalled();
});

/**
 * Release 5 fix B1. Stop B passed, then the switch turned on before the transport. The transport now
 * reports the block as `AutomatedSendBlocked` (before release 5 `sendPreRenderedEmail` returned
 * ok:true with an empty id, so the ledger said sent and the reply was recorded on the lead).
 * deliverOutboundRow throws the hold class, which the queue maps to `withdrawn` (kill_switch).
 */
it.each([
  ['send_document (pre-rendered path)', 'send_document', 'flag'],
  ['send_document, unreadable', 'send_document', 'unreadable'],
  ['maya_reply (agent identity path)', 'maya_reply:7', 'flag'],
])('B1: a transport block on %s is a hold, never sent or recorded', async (_l, composedBy, kind) => {
  const response = kind === 'unreadable' ? 'blocked_by_kill_switch_unreadable' : 'blocked_by_kill_switch';
  mockSend.mockResolvedValue({ ok: false, error: response, errorClass: 'AutomatedSendBlocked' });
  mockAgentSend.mockResolvedValue({ ok: false, error: response, errorClass: 'AutomatedSendBlocked' });
  const row = { ...base, composed_by: composedBy, recipient_ref: 'lead:7' } as any;
  await expect(deliverOutboundRow(row)).rejects.toMatchObject({
    error_class: 'AutomatedSendBlocked', cause_code: kind === 'unreadable' ? 'unreadable' : 'flag_on',
  });
  expect(mockLedger.size).toBe(0);
  expect(mockLogComm).not.toHaveBeenCalled();
  expect(mockActivity).not.toHaveBeenCalled();
});

it('B1 control: a provider rejection is still a failure, not a hold', async () => {
  mockSend.mockResolvedValue({ ok: false, error: 'nope', errorClass: 'ProviderRejected' });
  const row = { ...base, composed_by: 'send_document', recipient_ref: 'lead:7' } as any;
  const err = await deliverOutboundRow(row).catch((e) => e);
  expect(err).toBeInstanceOf(Error);
  expect((err as { error_class?: string }).error_class).toBeUndefined();
});

it('a Maya campaign reply goes out AS Maya and is recorded on the lead with agent_name', async () => {
  const row = { ...base, composed_by: 'maya_reply:7', recipient_ref: 'lead:7' } as any;
  expect(isMayaReplyRow(row)).toBe(true);
  await expect(deliverOutboundRow(row)).resolves.toEqual({ providerRef: 'mid-1' });
  expect(mockResolveIdentity).toHaveBeenCalledWith('Maya');
  expect(mockAgentSend).toHaveBeenCalledWith({ identity: MAYA, to: 'sam@example.com', subject: 'Re: See you Thursday', html: '<p>Yes, it is recorded.</p>', inReplyTo: null });
  expect(mockSend).not.toHaveBeenCalled();
  expect(mockLogComm).toHaveBeenCalledWith(expect.objectContaining({
    lead_id: 7, direction: 'outbound', status: 'sent', provider_message_id: 'mid-1',
    metadata: expect.objectContaining({ maya_reply: true, agent_name: 'Maya', outbound_approval_id: 'row-1' }),
  }));
  expect(mockActivity).toHaveBeenCalledWith(expect.objectContaining({ lead_id: 7, type: 'email_sent' }));
});

it('a Maya campaign reply with no resolvable identity falls back to the old sender with her reply-to', async () => {
  mockResolveIdentity.mockResolvedValue(null);
  const row = { ...base, composed_by: 'maya_reply:7', recipient_ref: 'lead:7' } as any;
  await expect(deliverOutboundRow(row)).resolves.toEqual({ providerRef: 'mid-old' });
  expect(mockSend).toHaveBeenCalledWith(expect.objectContaining({ replyTo: '"Maya at Colaberry" <maya@reply.colaberry.ai>' }));
});

it('an agent reply to a sender with no lead goes out as the agent and is recorded with agent_name, lead null', async () => {
  const row = { ...base, composed_by: 'agent_reply:maya:<m1@x.com>', recipient_ref: 'email:sam@example.com' } as any;
  await expect(deliverOutboundRow(row)).resolves.toEqual({ providerRef: 'mid-1' });
  expect(mockIdentityForSlug).toHaveBeenCalledWith('maya');
  expect(mockAgentSend.mock.calls[0][0].identity.fromHeader).toBe('"Maya" <maya@colaberry.com>');
  expect(mockAgentSend.mock.calls[0][0].identity.replyTo).toBe('maya@reply.colaberry.ai');
  expect(mockAgentSend.mock.calls[0][0].inReplyTo).toBe('<m1@x.com>');
  expect(mockIdentityForSlug).toHaveBeenCalledTimes(1); // resolved once, reused for the record
  expect(mockLogComm).toHaveBeenCalledWith(expect.objectContaining({
    lead_id: null, from_address: 'maya@colaberry.com', provider_message_id: 'mid-1',
    metadata: expect.objectContaining({ agent_name: 'Maya', agent_reply: true, outbound_approval_id: 'row-1' }),
  }));
  expect(mockActivity).not.toHaveBeenCalled();
});

it('an agent reply whose agent has no identity is refused, never sent as someone else', async () => {
  mockIdentityForSlug.mockResolvedValue(null);
  const row = { ...base, composed_by: 'agent_reply:ghost:<m1@x.com>', recipient_ref: 'email:sam@example.com' } as any;
  await expect(deliverOutboundRow(row)).rejects.toThrow(/ContractViolation/);
  expect(mockSend).not.toHaveBeenCalled();
  expect(mockAgentSend).not.toHaveBeenCalled();
});

it('a recording failure never turns a delivered message into a failed one', async () => {
  mockLogComm.mockRejectedValue(new Error('db'));
  for (const composed_by of ['maya_reply:7', 'agent_reply:maya:<m1@x.com>']) {
    const row = { ...base, id: `row-${composed_by}`, composed_by, recipient_ref: 'lead:7' } as any;
    await expect(deliverOutboundRow(row)).resolves.toEqual({ providerRef: 'mid-1' });
  }
});

/**
 * CHANGED 2026-12-02, and the old assertion is worth stating because it was deliberate.
 *
 * This test used to read "any other row is delivered exactly as before: no reply-to", and
 * asserted that a `maya_email:` row got NO reply-to. That was a containment assertion written
 * when reply-to was added for `maya_reply:` and Explorer rows: it froze everything else.
 *
 * The consequence was that a reply to a message Maya SENT went to `env.emailFrom`
 * (`info@colaberry.com`), which nothing watches and which her memory never reads. So a person
 * answering an email that opens "Hi, I'm Maya, an AI assistant on Colaberry's admissions team"
 * was writing into a void. Ali asked for it fixed on 2026-12-02, before the nurture programme
 * (which composes exactly these rows) has an audience.
 */
it('a message Maya SENT threads replies back to Maya, not to the unwatched info@ mailbox', async () => {
  const row = { ...base, composed_by: 'maya_email:explorer_welcome', recipient_ref: 'enr-1' } as any;
  await deliverOutboundRow(row);
  expect(mockSend.mock.calls[0][0].replyTo).toMatch(/maya@/);
  // Nothing is RECORDED for these: recording is for her replies to inbound mail, which join a
  // lead's conversation. This fix is about the envelope only.
  expect(mockAgentSend).not.toHaveBeenCalled();
  expect(mockLogComm).not.toHaveBeenCalled();
});

/**
 * The other half of the same fix, and the reason it is a predicate rather than a blanket.
 * `gov-proposal-studio-self-heal` and `send_document` rows also pass through
 * `deliverOutboundRow` and are not Maya's. Stamping her reply-to on them would put her name on
 * mail she did not write and route its answers to her memory.
 */
it('a row that is not Maya keeps no reply-to at all', async () => {
  for (const composed_by of ['gov-proposal-studio-self-heal', 'send_document']) {
    jest.clearAllMocks();
    mockSend.mockResolvedValue({ ok: true, messageId: 'mid-1' });
    const row = { ...base, id: `row-${composed_by}`, composed_by, recipient_ref: 'enr-1' } as any;
    await deliverOutboundRow(row);
    expect(mockSend.mock.calls[0][0]).not.toHaveProperty('replyTo');
  }
});

it('a failed send records nothing and throws', async () => {
  mockAgentSend.mockResolvedValue({ ok: false, error: 'rejected', errorClass: 'ProviderRejected' });
  const row = { ...base, composed_by: 'maya_reply:7', recipient_ref: 'lead:7' } as any;
  await expect(deliverOutboundRow(row)).rejects.toThrow();
  expect(mockLogComm).not.toHaveBeenCalled();
});

it('approving twice delivers once: the second is settled from the mockLedger, nothing sent or recorded again', async () => {
  for (const [composed_by, ref] of [['agent_reply:maya:<m1@x.com>', 'email:sam@example.com'], ['maya_reply:7', 'lead:7']]) {
    jest.clearAllMocks();
    mockAgentSend.mockResolvedValue({ ok: true, messageId: 'mid-1' });
    mockResolveIdentity.mockResolvedValue(MAYA);
    mockIdentityForSlug.mockResolvedValue(MAYA);
    const row = { ...base, id: `row-${composed_by}`, composed_by, recipient_ref: ref } as any;
    await expect(deliverOutboundRow(row)).resolves.toEqual({ providerRef: 'mid-1' });
    await expect(deliverOutboundRow(row)).resolves.toEqual({ providerRef: null });
    expect(mockAgentSend).toHaveBeenCalledTimes(1);
    expect(mockLogComm).toHaveBeenCalledTimes(1);
  }
});

it('nothing after a delivered agent reply can fail it, even if the identity lookup would now fail', async () => {
  mockIdentityForSlug.mockResolvedValueOnce(MAYA).mockRejectedValue(new Error('db down'));
  mockLogComm.mockRejectedValue(new Error('db down'));
  const row = { ...base, composed_by: 'agent_reply:maya:<m1@x.com>', recipient_ref: 'email:sam@example.com' } as any;
  await expect(deliverOutboundRow(row)).resolves.toEqual({ providerRef: 'mid-1' });
});
