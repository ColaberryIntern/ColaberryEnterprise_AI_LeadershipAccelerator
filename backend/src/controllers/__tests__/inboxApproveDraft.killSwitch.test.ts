/**
 * Stop guard R4: approving an inbox reply draft while automated sending is
 * stopped answers 409 and leaves the draft awaiting approval (the service throws
 * AutomatedSendBlockedError before its claim; see approveDraft.test.ts).
 */
const mockApproveDraft = jest.fn();

jest.mock('../../config/database', () => ({ sequelize: {} }));
jest.mock('../../config/env', () => ({ env: {} }));
for (const m of ['InboxEmail', 'InboxClassification', 'InboxReplyDraft', 'InboxRule', 'InboxVip', 'InboxAuditLog', 'InboxLearningEvent', 'InboxStyleProfile']) {
  jest.mock(`../../models/${m}`, () => ({ __esModule: true, default: {} }));
}
jest.mock('../../services/inbox/inboxAuditService', () => ({ logAuditEvent: jest.fn() }));
jest.mock('../../services/inbox/replyDraftService', () => ({ approveDraft: (...a: unknown[]) => mockApproveDraft(...a) }));

import { handleApproveDraft } from '../inboxController';

function call() {
  const req: any = { params: { draftId: 'd1' }, body: {}, admin: { email: 'kes@colaberry.com' } };
  const res: any = { status: jest.fn().mockReturnThis(), json: jest.fn() };
  return { req, res };
}

beforeEach(() => { mockApproveDraft.mockReset(); jest.spyOn(console, 'error').mockImplementation(() => undefined); });

it('a kill-switch block is 409 kill_switch_active, not 500', async () => {
  mockApproveDraft.mockRejectedValue(Object.assign(new Error('Automated send stopped (flag_on) for inbox_draft_reply'), { error_class: 'AutomatedSendBlocked' }));
  const { req, res } = call();
  await handleApproveDraft(req, res);
  expect(res.status).toHaveBeenCalledWith(409);
  expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ error: 'kill_switch_active' }));
});

it('control: any other failure is still 500', async () => {
  mockApproveDraft.mockRejectedValue(new Error('Draft not found: d1'));
  const { req, res } = call();
  await handleApproveDraft(req, res);
  expect(res.status).toHaveBeenCalledWith(500);
});
