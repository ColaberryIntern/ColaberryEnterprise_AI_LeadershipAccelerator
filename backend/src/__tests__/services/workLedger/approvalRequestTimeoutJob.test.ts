/**
 * The expiry sweep. Board change request 970c63e6 (2026-12-13): an expired
 * OUTBOUND approval request is rejected as "expired, not reviewed" and never
 * replayed; every other type keeps the old approve-on-expiry path.
 * approveApprovalRequest is mocked so this file stays scoped to the sweep's own
 * routing; its replay wiring is tested in its own file.
 */
import { ApprovalRequest } from '../../../models';
import { approveApprovalRequest } from '../../../services/workLedger/approvalRequestResolutionService';
import {
  sweepExpiredApprovalRequests, EXPIRY_REJECTER, EXPIRED_NOT_REVIEWED, EXPIRY_APPROVER,
} from '../../../services/workLedger/approvalRequestTimeoutJob';

jest.mock('../../../models', () => ({
  ApprovalRequest: { findAll: jest.fn(), update: jest.fn() },
}));
jest.mock('../../../services/workLedger/approvalRequestResolutionService', () => ({
  approveApprovalRequest: jest.fn(),
}));

const findAll = ApprovalRequest.findAll as unknown as jest.Mock;
const update = ApprovalRequest.update as unknown as jest.Mock;
const mockApprove = approveApprovalRequest as unknown as jest.Mock;
const NOW = new Date('2026-12-13T15:00:00Z');

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(console, 'log').mockImplementation(() => undefined);
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
  mockApprove.mockResolvedValue({ outcome: 'approved' });
  update.mockResolvedValue([1]);
});

describe('sweepExpiredApprovalRequests', () => {
  it('only looks at pending rows past their expires_at', async () => {
    findAll.mockResolvedValue([]);
    await sweepExpiredApprovalRequests(NOW);
    const where = findAll.mock.calls[0][0].where;
    expect(where.status).toBe('pending');
    expect(where.expires_at).toBeDefined();
  });

  it('happy path: an expired outbound request is REJECTED as expired_not_reviewed and never approved or replayed', async () => {
    findAll.mockResolvedValue([{ id: 'o1', action: 'reese_autonomous_outreach' }]);

    const result = await sweepExpiredApprovalRequests(NOW);

    expect(update).toHaveBeenCalledWith(
      { status: 'rejected', decided_by: EXPIRY_REJECTER, decided_at: NOW, decision_channel: EXPIRED_NOT_REVIEWED },
      { where: { id: 'o1', status: 'pending' } },
    );
    expect(mockApprove).not.toHaveBeenCalled();
    expect(result.rejected).toEqual(['o1']);
  });

  it('every outbound type in use today is rejected, none approved', async () => {
    const actions = ['reese_autonomous_outreach', 'reese_outreach_followup', 'reese_ticket_followup',
      'reese_welcome_student', 'reese_welcome_account', 'reese_dm_reply', 'dara_dm_reply'];
    findAll.mockResolvedValue(actions.map((action, i) => ({ id: `r${i}`, action })));

    const result = await sweepExpiredApprovalRequests(NOW);

    expect(result.rejected).toHaveLength(actions.length);
    expect(mockApprove).not.toHaveBeenCalled();
  });

  it('non-outbound types keep the old behaviour: approved through the real path', async () => {
    findAll.mockResolvedValue([
      { id: 'e1', action: 'reese_outreach_escalated' },
      { id: 'e2', action: 'ticket_dispatch' },
    ]);

    const result = await sweepExpiredApprovalRequests(NOW);

    expect(update).not.toHaveBeenCalled();
    expect(mockApprove).toHaveBeenCalledWith('e1', EXPIRY_APPROVER, 'auto_timeout');
    expect(mockApprove).toHaveBeenCalledWith('e2', EXPIRY_APPROVER, 'auto_timeout');
    expect(result.approved).toEqual(['e1', 'e2']);
  });

  it('idempotency/race: a row a human (or another run) already decided is skipped, not overwritten', async () => {
    findAll.mockResolvedValue([{ id: 'o1', action: 'reese_dm_reply' }]);
    update.mockResolvedValue([0]);

    const result = await sweepExpiredApprovalRequests(NOW);

    expect(result.rejected).toEqual([]);
    expect(result.skipped).toEqual(['o1']);
    expect(mockApprove).not.toHaveBeenCalled();
  });

  it('failure path: one row throwing is logged and the sweep still decides the next row', async () => {
    findAll.mockResolvedValue([
      { id: 'bad', action: 'reese_welcome_student' },
      { id: 'good', action: 'reese_welcome_account' },
    ]);
    update.mockRejectedValueOnce(Object.assign(new Error('db down'), { name: 'ConnectionError' }));

    const result = await sweepExpiredApprovalRequests(NOW);

    expect(result.failed).toEqual(['bad']);
    expect(result.rejected).toEqual(['good']);
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining('ConnectionError'));
  });

  it('boundary: no expired rows means no decisions at all', async () => {
    findAll.mockResolvedValue([]);
    const result = await sweepExpiredApprovalRequests(NOW);
    expect(update).not.toHaveBeenCalled();
    expect(mockApprove).not.toHaveBeenCalled();
    expect(result).toEqual({ rejected: [], approved: [], skipped: [], failed: [] });
  });
});
