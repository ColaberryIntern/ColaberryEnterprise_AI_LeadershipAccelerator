const mockGmailSend = jest.fn(async () => ({ data: { id: 'sent-msg-1', threadId: 'thread-1' } }));
const mockGmailModify = jest.fn(async () => ({ data: {} }));
const mockLabelsList = jest.fn(async () => ({ data: { labels: [] } }));
const mockLabelsCreate = jest.fn(async () => ({ data: { id: 'label-new-1' } }));

const fakeGmailClient = {
  users: {
    messages: { send: mockGmailSend, modify: mockGmailModify },
    labels: { list: mockLabelsList, create: mockLabelsCreate },
  },
};

jest.mock('../../inbox/inboxSyncService', () => ({
  getColaberryGmailClient: jest.fn(() => fakeGmailClient),
  getPersonalGmailClient: jest.fn(() => fakeGmailClient),
}));

const mockArchiveHotmail = jest.fn(async () => undefined);
jest.mock('../../inbox/graphMailService', () => ({
  archiveMessage: (...args: any[]) => mockArchiveHotmail(...args),
  isConfigured: () => true,
}));

const mockBcPost = jest.fn(async () => ({ id: 555, created_at: '2026-07-31T00:00:00Z' }));
const mockBcPut = jest.fn(async () => null);
const mockCloseTicket = jest.fn();
jest.mock('../../ops/basecampTickets', () => ({ closeTicket: (...args: any[]) => mockCloseTicket(...args) }));
jest.mock('../../automatedSendStop', () => require('../../__tests__/helpers/automatedSendStopDouble').automatedSendStopModule());

jest.mock('../../ops/basecampClient', () => ({
  bcPost: (...args: any[]) => mockBcPost(...args),
  bcPut: (...args: any[]) => mockBcPut(...args),
}));

import {
  executeEmailSend,
  executeEmailLabel,
  executeEmailArchive,
  executeBasecampComment,
  executeBasecampCompleteTodo,
  executeInternalAction,
  ClassifiedExecutionError,
} from '../caseActionExecutors';

function makeItem(overrides: Partial<any> = {}) {
  return {
    id: 'item-1',
    provider: 'gmail_colaberry',
    source_id: 'msg-1',
    title: 'Original subject',
    snapshot: { from_address: 'kes@example.com', message_id: '<orig@example.com>', thread_id: 'thread-1' },
    ...overrides,
  } as any;
}

function makeAction(overrides: Partial<any> = {}) {
  return {
    id: 'action-1',
    action_type: 'EMAIL_SEND',
    payload: { subject: 'Re: Original subject', body: 'Approved.' },
    target_id: null,
    ...overrides,
  } as any;
}

beforeEach(() => {
  mockGmailSend.mockClear();
  mockGmailModify.mockClear();
  mockLabelsList.mockClear();
  mockLabelsCreate.mockClear();
  mockArchiveHotmail.mockClear();
  mockBcPost.mockClear();
  mockBcPut.mockClear();
});

describe('executeEmailSend', () => {
  it('stop guard R4 (stop B): kill switch on -> AutomatedSendBlocked before Gmail is touched', async () => {
    const { stopDouble, ON } = require('../../__tests__/helpers/automatedSendStopDouble');
    stopDouble.always(ON);
    try {
      await expect(executeEmailSend(makeAction(), makeItem())).rejects.toMatchObject({ error_class: 'AutomatedSendBlocked' });
      expect(mockGmailSend).not.toHaveBeenCalled();
    } finally {
      stopDouble.reset();
    }
  });

  it('sends a threaded reply and returns a receipt with the new message/thread id', async () => {
    const receipt = await executeEmailSend(makeAction(), makeItem());
    expect(mockGmailSend).toHaveBeenCalledTimes(1);
    expect(receipt.message_id).toBe('sent-msg-1');
    expect(receipt.sent_to).toBe('kes@example.com');
  });

  it('includes In-Reply-To threading when the original message_id is known', async () => {
    await executeEmailSend(makeAction(), makeItem());
    const callArgs = mockGmailSend.mock.calls[0][0];
    const decoded = Buffer.from(callArgs.requestBody.raw.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString();
    expect(decoded).toContain('In-Reply-To: <orig@example.com>');
  });

  it('throws a classified, catchable error when the item has no target', async () => {
    await expect(executeEmailSend(makeAction(), null)).rejects.toThrow(ClassifiedExecutionError);
  });

  it('throws when the Gmail client is not configured', async () => {
    const { getColaberryGmailClient } = require('../../inbox/inboxSyncService');
    getColaberryGmailClient.mockReturnValueOnce(null);
    await expect(executeEmailSend(makeAction(), makeItem())).rejects.toThrow(ClassifiedExecutionError);
  });

  // Regression coverage: caseActionPlanner.ts's reply-target fallback picks a
  // sent_email item (Ali's own prior reply) when a case has no INCLUDED
  // inbound email. For those items the customer is the RECIPIENT, not the
  // sender — sending to from_address there would email Ali himself.
  it('sends to the recorded recipient (to_addresses), not the sender, when the target item is a sent_email', async () => {
    const item = makeItem({
      source_type: 'sent_email',
      snapshot: { from_address: 'ali@colaberry.com', to_addresses: ['customer@example.com'], message_id: '<orig@example.com>', thread_id: 'thread-1' },
    });
    const receipt = await executeEmailSend(makeAction(), item);
    expect(receipt.sent_to).toBe('customer@example.com');
  });

  it('throws a classified error when a sent_email target has no recorded recipient', async () => {
    const item = makeItem({ source_type: 'sent_email', snapshot: { from_address: 'ali@colaberry.com', to_addresses: [] } });
    await expect(executeEmailSend(makeAction(), item)).rejects.toThrow(ClassifiedExecutionError);
  });

  // Regression coverage: a raw Gmail 429 used to surface as the bare, useless
  // error_class "Error" in caseExecutionService.ts's catch-all, indistinguishable
  // from any other failure. Ali hit this live.
  it('classifies a Gmail rate-limit response as RateLimitError instead of a bare Error', async () => {
    mockGmailSend.mockRejectedValueOnce(Object.assign(new Error('User-rate limit exceeded.  Retry after 2026-08-01T03:10:54.542Z'), { code: 429 }));
    await expect(executeEmailSend(makeAction(), makeItem())).rejects.toMatchObject({ error_class: 'RateLimitError' });
  });

  it('classifies a Gmail 401/403 response as AuthError', async () => {
    mockGmailSend.mockRejectedValueOnce(Object.assign(new Error('Invalid Credentials'), { code: 401 }));
    await expect(executeEmailSend(makeAction(), makeItem())).rejects.toMatchObject({ error_class: 'AuthError' });
  });

  it('classifies a Gmail 5xx response as UpstreamUnavailable', async () => {
    mockGmailSend.mockRejectedValueOnce(Object.assign(new Error('Backend Error'), { code: 503 }));
    await expect(executeEmailSend(makeAction(), makeItem())).rejects.toMatchObject({ error_class: 'UpstreamUnavailable' });
  });

  it('classifies a network timeout as TimeoutError', async () => {
    mockGmailSend.mockRejectedValueOnce(Object.assign(new Error('connect ETIMEDOUT 1.2.3.4:443'), { code: 'ETIMEDOUT' }));
    await expect(executeEmailSend(makeAction(), makeItem())).rejects.toMatchObject({ error_class: 'TimeoutError' });
  });

  it('classifies an unrecognized provider failure as UpstreamError, never the bare "Error" class', async () => {
    mockGmailSend.mockRejectedValueOnce(new Error('Something unexpected from Gmail'));
    await expect(executeEmailSend(makeAction(), makeItem())).rejects.toMatchObject({ error_class: 'UpstreamError' });
  });
});

describe('executeEmailLabel', () => {
  it('creates the label if it does not exist yet, then removes INBOX and applies it', async () => {
    const receipt = await executeEmailLabel(makeAction({ action_type: 'EMAIL_LABEL', payload: { label: 'Inbox Intel/Resolved' } }), makeItem());
    expect(mockLabelsCreate).toHaveBeenCalledTimes(1);
    expect(mockGmailModify).toHaveBeenCalledWith(
      expect.objectContaining({ requestBody: expect.objectContaining({ removeLabelIds: ['INBOX'] }) })
    );
    expect(receipt.label_applied).toBe('Inbox Intel/Resolved');
  });

  it('reuses an existing label instead of creating a duplicate', async () => {
    mockLabelsList.mockResolvedValueOnce({ data: { labels: [{ id: 'existing-label', name: 'Inbox Intel/Resolved' }] } });
    await executeEmailLabel(makeAction({ payload: { label: 'Inbox Intel/Resolved' } }), makeItem());
    expect(mockLabelsCreate).not.toHaveBeenCalled();
  });
});

describe('executeEmailArchive', () => {
  it('routes Gmail providers to label-based archiving, not Hotmail move', async () => {
    await executeEmailArchive(makeAction({ action_type: 'EMAIL_ARCHIVE' }), makeItem({ provider: 'gmail_colaberry' }));
    expect(mockGmailModify).toHaveBeenCalledTimes(1);
    expect(mockArchiveHotmail).not.toHaveBeenCalled();
  });

  it('archives via the Hotmail/Graph adapter for hotmail-provider items', async () => {
    const receipt = await executeEmailArchive(makeAction({ action_type: 'EMAIL_ARCHIVE' }), makeItem({ provider: 'hotmail', source_id: 'hm-1' }));
    expect(mockArchiveHotmail).toHaveBeenCalledWith('hm-1');
    expect(receipt.archived).toBe(true);
  });
});

describe('executeBasecampComment', () => {
  it('posts a comment via the shared basecampClient and returns the comment id', async () => {
    const receipt = await executeBasecampComment(
      makeAction({ action_type: 'BASECAMP_COMMENT', target_id: '555', payload: { project_id: '9', comment: 'Resolved.' } }),
      null
    );
    expect(mockBcPost).toHaveBeenCalledWith('/buckets/9/recordings/555/comments.json', { content: 'Resolved.' });
    expect(receipt.comment_id).toBe(555);
  });

  it('throws a classified error when project_id/recording id cannot be determined', async () => {
    await expect(executeBasecampComment(makeAction({ action_type: 'BASECAMP_COMMENT', target_id: null, payload: {} }), null)).rejects.toThrow(
      ClassifiedExecutionError
    );
  });
});

describe('executeBasecampCompleteTodo (two-PDF close gate)', () => {
  const action = () => makeAction({ action_type: 'BASECAMP_COMPLETE_TODO', payload: { project_id: '49670056' }, target_id: '42' });

  it('closes through the gate and never calls the completion endpoint itself', async () => {
    mockCloseTicket.mockResolvedValueOnce({ ok: true, already: false });
    await expect(executeBasecampCompleteTodo(action(), null)).resolves.toEqual({ todo_id: '42', completed: true, already: false });
    expect(mockCloseTicket).toHaveBeenCalledWith('49670056', '42');
    expect(mockBcPut).not.toHaveBeenCalled();
    expect(mockBcPost).not.toHaveBeenCalled();
  });

  it('a gate refusal fails the action as a ContractViolation and leaves the to-do open', async () => {
    mockCloseTicket.mockResolvedValueOnce({ ok: false, rule: 1, reason: 'A to-do needs at least 2 visual PDFs to close; this one has 0.' });
    const err = await executeBasecampCompleteTodo(action(), null).catch((e) => e);
    expect(err).toBeInstanceOf(ClassifiedExecutionError);
    expect(err.error_class).toBe('ContractViolation');
    expect(err.message).toContain('at least 2 visual PDFs');
  });

  it('already closed is a success, so a replay is idempotent', async () => {
    mockCloseTicket.mockResolvedValueOnce({ ok: true, already: true });
    await expect(executeBasecampCompleteTodo(action(), null)).resolves.toMatchObject({ completed: true, already: true });
  });

  it('missing ids are a validation error before any Basecamp call', async () => {
    mockCloseTicket.mockClear();
    const err = await executeBasecampCompleteTodo(makeAction({ action_type: 'BASECAMP_COMPLETE_TODO', payload: {}, target_id: null }), makeItem({ source_id: null, snapshot: {} })).catch((e) => e);
    expect(err.error_class).toBe('ValidationError');
    expect(mockCloseTicket).not.toHaveBeenCalled();
  });
});

describe('executeInternalAction', () => {
  it('always succeeds deterministically with no external call', async () => {
    const receipt = await executeInternalAction(makeAction({ action_type: 'MARK_WAITING', payload: { owner: 'vendor@example.com' } }));
    expect(receipt.action_type).toBe('MARK_WAITING');
    expect(mockGmailSend).not.toHaveBeenCalled();
    expect(mockBcPost).not.toHaveBeenCalled();
  });
});
