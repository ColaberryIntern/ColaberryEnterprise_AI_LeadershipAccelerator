/**
 * Real-enforcement scoping, Phase 1 (2026-09-20) — the auto-approve-timeout
 * sweep. Calls the real approveApprovalRequest() (mocked here so this file
 * stays scoped to the sweep's own query/loop logic; approveApprovalRequest's
 * own replay wiring is tested in its own file).
 *
 * Kill switch (stop-guard R1, plan X5 rows "R1"): the flag is read through the
 * REAL shared reader (automatedSendStop.ts); only launchSafety's strict read is
 * mocked, and every test sets it explicitly.
 */
import { ApprovalRequest } from '../../../models';
import { approveApprovalRequest } from '../../../services/workLedger/approvalRequestResolutionService';
import { sweepExpiredApprovalRequests } from '../../../services/workLedger/approvalRequestTimeoutJob';
import { isKillSwitchActiveStrict } from '../../../services/launchSafety';
import { APPROVAL_REVIEW_WINDOW_MS } from '../../../services/workLedger/agentActionAuthorizationBridge';

jest.mock('../../../models', () => ({
  ApprovalRequest: { findAll: jest.fn(), update: jest.fn() },
}));
jest.mock('../../../services/workLedger/approvalRequestResolutionService', () => ({
  approveApprovalRequest: jest.fn(),
}));
jest.mock('../../../services/workLedger/agentActionAuthorizationBridge', () => ({
  APPROVAL_REVIEW_WINDOW_MS: 4 * 60 * 60 * 1000,
}));
jest.mock('../../../services/launchSafety', () => ({
  isKillSwitchActive: jest.fn(),
  isKillSwitchActiveStrict: jest.fn(),
}));

const findAll = ApprovalRequest.findAll as unknown as jest.Mock;
const update = ApprovalRequest.update as unknown as jest.Mock;
const mockApprove = approveApprovalRequest as unknown as jest.Mock;
const strict = isKillSwitchActiveStrict as unknown as jest.Mock;

beforeEach(() => {
  jest.clearAllMocks();
  mockApprove.mockResolvedValue({ outcome: 'approved' });
  update.mockResolvedValue([0]);
  strict.mockResolvedValue(false);
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => jest.restoreAllMocks());

/** The update calls whose where clause targets the flag-held rows. */
const heldExpiryCalls = () => update.mock.calls.filter(([, o]) => o.where.reason_code === 'kill_switch_active');
const extensionCalls = () => update.mock.calls.filter(([v]) => 'expires_at' in v);

describe('sweepExpiredApprovalRequests', () => {
  it('happy path: queries only status=pending rows past their real expires_at, and approves each one via the real path', async () => {
    findAll.mockResolvedValue([{ id: 'a1' }, { id: 'a2' }]);

    await sweepExpiredApprovalRequests();

    const callArgs = findAll.mock.calls[0][0];
    expect(callArgs.where.status).toBe('pending');
    expect(callArgs.where.expires_at).toBeDefined();
    expect(mockApprove).toHaveBeenCalledTimes(2);
    expect(mockApprove).toHaveBeenCalledWith('a1', 'system:auto_approve_timeout', 'auto_timeout');
    expect(mockApprove).toHaveBeenCalledWith('a2', 'system:auto_approve_timeout', 'auto_timeout');
  });

  it('boundary: no expired rows means no approve calls, never a fabricated action', async () => {
    findAll.mockResolvedValue([]);

    await sweepExpiredApprovalRequests();

    expect(mockApprove).not.toHaveBeenCalled();
  });
});

describe('sweepExpiredApprovalRequests — kill switch (R1)', () => {
  it('flag OFF: expires flag-held rows FIRST (conditional on pending), then approves ordinary rows only', async () => {
    const order: string[] = [];
    update.mockImplementation(async () => { order.push('expire_held'); return [2]; });
    findAll.mockImplementation(async () => { order.push('find_ordinary'); return [{ id: 'o1' }]; });

    await sweepExpiredApprovalRequests();

    expect(order).toEqual(['expire_held', 'find_ordinary']);
    expect(heldExpiryCalls()).toHaveLength(1);
    const [values, opts] = heldExpiryCalls()[0];
    expect(opts.where).toEqual({ status: 'pending', reason_code: 'kill_switch_active' });
    expect(values).toMatchObject({ status: 'expired', decided_by: 'system:kill_switch', decision_channel: 'kill_switch_expiry' });
    expect(mockApprove).toHaveBeenCalledTimes(1);
    expect(mockApprove).toHaveBeenCalledWith('o1', 'system:auto_approve_timeout', 'auto_timeout');
    expect(extensionCalls()).toHaveLength(0);
  });

  it('X5: flag OFF after a stop -> the sweep approves and replays nothing the flag held (expires them instead)', async () => {
    findAll.mockResolvedValue([]);
    await sweepExpiredApprovalRequests();
    expect(heldExpiryCalls()).toHaveLength(1);
    expect(mockApprove).not.toHaveBeenCalled();
  });

  it.each([
    ['ON', () => strict.mockResolvedValue(true)],
    ['UNREADABLE', () => strict.mockRejectedValue(new Error('db down'))],
  ])('flag %s: expires flag-held rows, gives expired ordinary rows a fresh 4 h window, NEVER approves', async (_label, set) => {
    set();
    const before = Date.now();

    await sweepExpiredApprovalRequests();

    expect(heldExpiryCalls()).toHaveLength(1);
    expect(extensionCalls()).toHaveLength(1);
    const [values, opts] = extensionCalls()[0];
    expect(opts.where.status).toBe('pending');
    expect(opts.where.expires_at).toBeDefined();
    const newExpiry = (values.expires_at as Date).getTime();
    expect(newExpiry).toBeGreaterThanOrEqual(before + APPROVAL_REVIEW_WINDOW_MS);
    expect(newExpiry).toBeLessThanOrEqual(Date.now() + APPROVAL_REVIEW_WINDOW_MS);
    expect(findAll).not.toHaveBeenCalled();
    expect(mockApprove).not.toHaveBeenCalled();
  });

  it('turned ON partway: approve returns blocked_by_kill_switch on row 2 of 3, so row 3 is never attempted', async () => {
    findAll.mockResolvedValue([{ id: 'r1' }, { id: 'r2' }, { id: 'r3' }]);
    mockApprove
      .mockResolvedValueOnce({ outcome: 'approved' })
      .mockResolvedValueOnce({ outcome: 'blocked_by_kill_switch' });

    await sweepExpiredApprovalRequests();

    expect(mockApprove.mock.calls.map((c) => c[0])).toEqual(['r1', 'r2']);
  });

  it('an unreadable flag seen partway also ends the loop', async () => {
    findAll.mockResolvedValue([{ id: 'r1' }, { id: 'r2' }]);
    mockApprove.mockResolvedValueOnce({ outcome: 'kill_switch_unreadable' });
    await sweepExpiredApprovalRequests();
    expect(mockApprove).toHaveBeenCalledTimes(1);
  });

  it('one row throwing does not stop the others, and is logged with an error_class', async () => {
    findAll.mockResolvedValue([{ id: 'r1' }, { id: 'r2' }]);
    mockApprove.mockRejectedValueOnce(new Error('boom'));

    await sweepExpiredApprovalRequests();

    expect(mockApprove).toHaveBeenCalledTimes(2);
    const lines = (console.error as jest.Mock).mock.calls.map((c) => String(c[0]));
    expect(lines.some((l) => l.includes('"event":"auto_approve_row_failed"') && l.includes('"error_class"'))).toBe(true);
  });

  it('idempotent: running twice during a stop makes the same writes and approves nothing', async () => {
    strict.mockResolvedValue(true);
    await sweepExpiredApprovalRequests();
    const first = update.mock.calls.map(([v, o]) => [Object.keys(v).sort(), Object.keys(o.where).sort(), o.where.reason_code]);
    update.mockClear();
    await sweepExpiredApprovalRequests();
    const second = update.mock.calls.map(([v, o]) => [Object.keys(v).sort(), Object.keys(o.where).sort(), o.where.reason_code]);
    expect(second).toEqual(first);
    expect(mockApprove).not.toHaveBeenCalled();
  });
});
