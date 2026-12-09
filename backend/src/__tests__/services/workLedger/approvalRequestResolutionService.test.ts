/**
 * Real-enforcement scoping, Phase 1 slice 1 — the first real approve/reject
 * mechanism for ApprovalRequest. Pins the not-found/not-pending guards (an
 * id from a different flow, or a row already decided, is never silently
 * re-decided), the real who/when/how fields getting set, and bulk-approve's
 * best-effort-per-id contract (one bad id never fails the whole batch).
 *
 * Stop-guard R1 (2026-12-08): decisions are now ONE conditional static
 * `ApprovalRequest.update(... where {id, status:'pending'})`, and approval reads
 * the kill switch through the real shared reader first. launchSafety's strict
 * read is the only flag mock, set explicitly in every test.
 */
import { ApprovalRequest } from '../../../models';
import {
  listPendingApprovalRequests,
  approveApprovalRequest,
  rejectApprovalRequest,
  bulkApproveApprovalRequests,
} from '../../../services/workLedger/approvalRequestResolutionService';
import { replayApprovedAction } from '../../../services/workLedger/approvalRequestReplayService';
import { isKillSwitchActiveStrict } from '../../../services/launchSafety';

jest.mock('../../../models', () => ({
  ApprovalRequest: { findByPk: jest.fn(), findAll: jest.fn(), update: jest.fn() },
}));
// Real-enforcement scoping, Phase 1 (2026-09-20) — approveApprovalRequest()
// now calls this. Mocked here so these tests stay scoped to the resolution
// service's own logic; replayApprovedAction's own real behavior (including
// the double-fire bug plan-audit caught) is tested in its own file, against
// the real implementation.
jest.mock('../../../services/workLedger/approvalRequestReplayService', () => ({
  replayApprovedAction: jest.fn(),
}));
jest.mock('../../../services/launchSafety', () => ({
  isKillSwitchActive: jest.fn(),
  isKillSwitchActiveStrict: jest.fn(),
}));

const findByPk = ApprovalRequest.findByPk as unknown as jest.Mock;
const findAll = ApprovalRequest.findAll as unknown as jest.Mock;
const update = ApprovalRequest.update as unknown as jest.Mock;
const mockReplayApprovedAction = replayApprovedAction as unknown as jest.Mock;
const strict = isKillSwitchActiveStrict as unknown as jest.Mock;

function pendingRow(overrides: Partial<Record<string, any>> = {}) {
  return {
    id: 'approval-1',
    status: 'pending',
    reason_code: 'requires_approval:outreach',
    set: jest.fn(),
    reload: jest.fn().mockResolvedValue(undefined),
    ...overrides,
  };
}

/** The decision update calls (status approved/rejected, conditional on pending). */
const decisionCalls = () => update.mock.calls.filter(([, o]) => o.where.status === 'pending');

let warnLines: string[];
beforeEach(() => {
  jest.clearAllMocks();
  mockReplayApprovedAction.mockResolvedValue({ replayed: true, reason: 'replayed' });
  update.mockResolvedValue([1]);
  strict.mockResolvedValue(false);
  warnLines = [];
  jest.spyOn(console, 'warn').mockImplementation((l?: any) => { warnLines.push(String(l)); });
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => jest.restoreAllMocks());

describe('listPendingApprovalRequests', () => {
  it('happy path: lists real pending rows, oldest first', async () => {
    findAll.mockResolvedValue([pendingRow(), pendingRow({ id: 'approval-2' })]);

    const rows = await listPendingApprovalRequests();

    expect(rows).toHaveLength(2);
    expect(findAll).toHaveBeenCalledWith(
      expect.objectContaining({ where: { status: 'pending' }, order: [['created_at', 'ASC']] }),
    );
  });
});

describe('approveApprovalRequest', () => {
  it('happy path: a real pending row transitions to approved with the real decider recorded, by a conditional update', async () => {
    const row = pendingRow();
    findByPk.mockResolvedValue(row);

    const result = await approveApprovalRequest('approval-1', 'ali@colaberry.com');

    expect(result.outcome).toBe('approved');
    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'approved', decided_by: 'ali@colaberry.com', decision_channel: 'admin_ui' }),
      { where: { id: 'approval-1', status: 'pending' } },
    );
    expect(update.mock.calls[0][0].decided_at).toBeInstanceOf(Date);
    expect(row.set).toHaveBeenCalledWith(expect.objectContaining({ status: 'approved' }));
  });

  it('boundary: an id that does not exist returns not_found rather than throwing', async () => {
    findByPk.mockResolvedValue(null);

    const result = await approveApprovalRequest('does-not-exist', 'ali@colaberry.com');

    expect(result).toEqual({ outcome: 'not_found' });
  });

  it('boundary: an already-decided row is never re-decided', async () => {
    const row = pendingRow({ status: 'rejected' });
    findByPk.mockResolvedValue(row);

    const result = await approveApprovalRequest('approval-1', 'ali@colaberry.com');

    expect(result.outcome).toBe('not_pending');
    expect(update).not.toHaveBeenCalled();
  });

  it('race lost to a reject: the conditional update matches 0 rows -> not_pending, reloaded, and NO replay', async () => {
    const row = pendingRow();
    findByPk.mockResolvedValue(row);
    update.mockResolvedValue([0]);

    const result = await approveApprovalRequest('approval-1', 'ali@colaberry.com');

    expect(result.outcome).toBe('not_pending');
    expect(row.reload).toHaveBeenCalled();
    expect(mockReplayApprovedAction).not.toHaveBeenCalled();
  });

  // Real-enforcement scoping, Phase 1 (2026-09-20).
  describe('replay wiring', () => {
    it('happy path: a successful approve triggers exactly one replay call for the real row', async () => {
      const row = pendingRow();
      findByPk.mockResolvedValue(row);

      await approveApprovalRequest('approval-1', 'ali@colaberry.com');

      expect(mockReplayApprovedAction).toHaveBeenCalledTimes(1);
      expect(mockReplayApprovedAction).toHaveBeenCalledWith(row);
    });

    it('an already-not-pending row never reaches the replay call', async () => {
      const row = pendingRow({ status: 'approved' });
      findByPk.mockResolvedValue(row);

      await approveApprovalRequest('approval-1', 'ali@colaberry.com');

      expect(mockReplayApprovedAction).not.toHaveBeenCalled();
    });

    it('fail-open: a replay failure never makes the approve call itself report failure', async () => {
      const row = pendingRow();
      findByPk.mockResolvedValue(row);
      mockReplayApprovedAction.mockRejectedValue(new Error('send failed'));

      const result = await approveApprovalRequest('approval-1', 'ali@colaberry.com');

      expect(result.outcome).toBe('approved');
    });
  });

  describe('kill switch (R1)', () => {
    it.each([
      ['ON', () => strict.mockResolvedValue(true), 'blocked_by_kill_switch'],
      ['UNREADABLE', () => strict.mockRejectedValue(new Error('db down')), 'kill_switch_unreadable'],
    ])('flag %s: returns the block BEFORE reading the row: no findByPk, no update, no replay', async (_l, set, outcome) => {
      set();

      const result = await approveApprovalRequest('approval-1', 'ali@colaberry.com');

      expect(result).toEqual({ outcome });
      expect(findByPk).not.toHaveBeenCalled();
      expect(update).not.toHaveBeenCalled();
      expect(mockReplayApprovedAction).not.toHaveBeenCalled();
    });

    it('X5: a flag-held row with the flag OFF is never approved, by a person or a timer -> held_by_kill_switch', async () => {
      findByPk.mockResolvedValue(pendingRow({ reason_code: 'kill_switch_active' }));

      const byPerson = await approveApprovalRequest('approval-1', 'ali@colaberry.com');
      const byTimer = await approveApprovalRequest('approval-1', 'system:auto_approve_timeout', 'auto_timeout');

      expect(byPerson.outcome).toBe('held_by_kill_switch');
      expect(byTimer.outcome).toBe('held_by_kill_switch');
      expect(update).not.toHaveBeenCalled();
      expect(mockReplayApprovedAction).not.toHaveBeenCalled();
    });

    it.each([
      ['blocked_by_kill_switch'],
      ['kill_switch_unreadable'],
    ])('partway (%s at the claim): expires the row with a compensating conditional update, no replay_not_performed line', async (stop) => {
      const row = pendingRow();
      findByPk.mockResolvedValue(row);
      mockReplayApprovedAction.mockResolvedValue({ replayed: false, reason: 'blocked_by_kill_switch', stop });

      const result = await approveApprovalRequest('approval-1', 'ali@colaberry.com');

      expect(result.outcome).toBe(stop);
      expect(update).toHaveBeenLastCalledWith(
        { status: 'expired', decision_channel: 'kill_switch_partway' },
        { where: { id: 'approval-1', status: 'approved', replayed_at: null } },
      );
      expect(warnLines.some((l) => l.includes('replay_not_performed'))).toBe(false);
      expect(warnLines.some((l) => l.includes('approval_expired_by_kill_switch_partway'))).toBe(true);
    });
  });
});

describe('rejectApprovalRequest', () => {
  it('happy path: a real pending row transitions to rejected with the real decider recorded, by a conditional update', async () => {
    const row = pendingRow();
    findByPk.mockResolvedValue(row);

    const result = await rejectApprovalRequest('approval-1', 'ali@colaberry.com');

    expect(result.outcome).toBe('rejected');
    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'rejected', decided_by: 'ali@colaberry.com' }),
      { where: { id: 'approval-1', status: 'pending' } },
    );
  });

  it('boundary: an already-approved row is never re-decided', async () => {
    const row = pendingRow({ status: 'approved' });
    findByPk.mockResolvedValue(row);

    const result = await rejectApprovalRequest('approval-1', 'ali@colaberry.com');

    expect(result.outcome).toBe('not_pending');
    expect(update).not.toHaveBeenCalled();
  });

  it('race lost to an approve: 0 rows -> not_pending, reloaded', async () => {
    const row = pendingRow();
    findByPk.mockResolvedValue(row);
    update.mockResolvedValue([0]);

    const result = await rejectApprovalRequest('approval-1', 'ali@colaberry.com');

    expect(result.outcome).toBe('not_pending');
    expect(row.reload).toHaveBeenCalled();
  });

  it('kill switch ON: rejecting still works (it sends nothing) and never reads the flag', async () => {
    strict.mockResolvedValue(true);
    findByPk.mockResolvedValue(pendingRow({ reason_code: 'kill_switch_active' }));

    const result = await rejectApprovalRequest('approval-1', 'ali@colaberry.com');

    expect(result.outcome).toBe('rejected');
    expect(strict).not.toHaveBeenCalled();
  });
});

describe('bulkApproveApprovalRequests', () => {
  it('happy path: every real pending id in the batch gets approved', async () => {
    findByPk.mockImplementation((id: string) => Promise.resolve(pendingRow({ id })));

    const result = await bulkApproveApprovalRequests(['a1', 'a2', 'a3'], 'ali@colaberry.com');

    expect(result.approved).toEqual(['a1', 'a2', 'a3']);
    expect(result.skipped).toEqual([]);
  });

  it('boundary: one bad id in the batch is reported, never fails the whole batch', async () => {
    findByPk.mockImplementation((id: string) =>
      Promise.resolve(id === 'missing' ? null : pendingRow({ id })),
    );

    const result = await bulkApproveApprovalRequests(['a1', 'missing', 'a3'], 'ali@colaberry.com');

    expect(result.approved).toEqual(['a1', 'a3']);
    expect(result.skipped).toEqual([{ id: 'missing', reason: 'not_found' }]);
  });

  // Real-enforcement scoping, Phase 1 (2026-09-20) — the EXACT scenario an
  // independent plan-audit caught before any code shipped: the original
  // design wired replayApprovedAction() into BOTH approveApprovalRequest()
  // AND bulkApproveApprovalRequests(), which would have fired a real send
  // TWICE per bulk-approved row (this function delegates every id through
  // approveApprovalRequest() below, which already replays once on its own).
  // This test is the concrete proof the fix holds — not just a single-approve
  // test in isolation.
  it('replay fires EXACTLY ONCE per row through the bulk path, never twice — the exact bug plan-audit caught', async () => {
    findByPk.mockImplementation((id: string) => Promise.resolve(pendingRow({ id })));

    await bulkApproveApprovalRequests(['a1', 'a2'], 'ali@colaberry.com');

    expect(mockReplayApprovedAction).toHaveBeenCalledTimes(2); // once per row, not 4
  });

  it.each([
    ['ON', () => strict.mockResolvedValue(true), 'blocked_by_kill_switch'],
    ['UNREADABLE', () => strict.mockRejectedValue(new Error('db down')), 'kill_switch_unreadable'],
  ])('kill switch %s up front: every id skipped with the reason, zero reads, zero updates', async (_l, set, reason) => {
    set();

    const result = await bulkApproveApprovalRequests(['a1', 'a2'], 'ali@colaberry.com');

    expect(result).toEqual({ approved: [], skipped: [{ id: 'a1', reason }, { id: 'a2', reason }] });
    expect(findByPk).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
  });

  it('turned ON partway on id 2 of 3: id 3 is skipped without a call', async () => {
    findByPk.mockImplementation((id: string) => Promise.resolve(pendingRow({ id })));
    // up-front read, a1's read: clear; a2's read: on.
    strict.mockResolvedValueOnce(false).mockResolvedValueOnce(false).mockResolvedValue(true);

    const result = await bulkApproveApprovalRequests(['a1', 'a2', 'a3'], 'ali@colaberry.com');

    expect(result.approved).toEqual(['a1']);
    expect(result.skipped).toEqual([
      { id: 'a2', reason: 'blocked_by_kill_switch' },
      { id: 'a3', reason: 'blocked_by_kill_switch' },
    ]);
    expect(findByPk.mock.calls.map((c) => c[0])).toEqual(['a1']);
    expect(decisionCalls()).toHaveLength(1);
  });
});
