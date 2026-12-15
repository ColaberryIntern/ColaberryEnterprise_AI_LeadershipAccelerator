/**
 * The expiry sweep (approvalRequestTimeoutJob.ts).
 *
 * Board change request 970c63e6 (2026-12-13): an expired OUTBOUND approval
 * request is rejected as "expired, not reviewed" and never replayed; every
 * other type keeps the approve-on-expiry path. approveApprovalRequest is mocked
 * so this file stays scoped to the sweep's own routing; its replay wiring is
 * tested in its own file.
 *
 * Kill switch (stop-guard R1, plan X5 rows "R1"): the flag is read through the
 * REAL shared reader (automatedSendStop.ts); only launchSafety's strict read is
 * mocked, and every test sets it explicitly. The sweep always makes one update
 * first (expiring the rows the flag itself held), so the outbound tests below
 * look only at the per-row decision updates.
 */
import { ApprovalRequest } from '../../../models';
import { approveApprovalRequest } from '../../../services/workLedger/approvalRequestResolutionService';
import {
  sweepExpiredApprovalRequests, EXPIRY_REJECTER, EXPIRED_NOT_REVIEWED, EXPIRY_APPROVER,
} from '../../../services/workLedger/approvalRequestTimeoutJob';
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
const NOW = new Date('2026-12-13T15:00:00Z');

/** An internal (non-outbound) action, so the row takes the approve path. */
const INTERNAL = 'ticket_dispatch';

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(console, 'log').mockImplementation(() => undefined);
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
  mockApprove.mockResolvedValue({ outcome: 'approved' });
  update.mockResolvedValue([1]);
  strict.mockResolvedValue(false);
});
afterEach(() => jest.restoreAllMocks());

/** The update calls whose where clause targets the flag-held rows. */
const heldExpiryCalls = () => update.mock.calls.filter(([, o]) => o.where.reason_code === 'kill_switch_active');
const extensionCalls = () => update.mock.calls.filter(([v]) => 'expires_at' in v);
/** The per-row decision updates (outbound rejections), keyed by row id. */
const decisionCalls = () => update.mock.calls.filter(([, o]) => 'id' in o.where);

describe('sweepExpiredApprovalRequests: expiry routing (970c63e6)', () => {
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

    expect(decisionCalls()).toHaveLength(0);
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
    update.mockImplementation(async (_v: unknown, o: { where: { id?: string } }) => {
      if (o.where.id === 'bad') throw Object.assign(new Error('db down'), { name: 'ConnectionError' });
      return [1];
    });

    const result = await sweepExpiredApprovalRequests(NOW);

    expect(result.failed).toEqual(['bad']);
    expect(result.rejected).toEqual(['good']);
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining('ConnectionError'));
  });

  it('boundary: no expired rows means no decisions at all', async () => {
    findAll.mockResolvedValue([]);
    const result = await sweepExpiredApprovalRequests(NOW);
    expect(decisionCalls()).toHaveLength(0);
    expect(mockApprove).not.toHaveBeenCalled();
    expect(result).toEqual({ rejected: [], approved: [], skipped: [], failed: [], held: false });
  });
});

describe('sweepExpiredApprovalRequests: kill switch (R1)', () => {
  it('flag OFF: expires flag-held rows FIRST (conditional on pending), then decides ordinary rows only', async () => {
    const order: string[] = [];
    update.mockImplementation(async () => { order.push('expire_held'); return [2]; });
    findAll.mockImplementation(async () => { order.push('find_ordinary'); return [{ id: 'o1', action: INTERNAL }]; });

    await sweepExpiredApprovalRequests(NOW);

    expect(order).toEqual(['expire_held', 'find_ordinary']);
    expect(heldExpiryCalls()).toHaveLength(1);
    const [values, opts] = heldExpiryCalls()[0];
    expect(opts.where).toEqual({ status: 'pending', reason_code: 'kill_switch_active' });
    expect(values).toMatchObject({ status: 'expired', decided_by: 'system:kill_switch', decision_channel: 'kill_switch_expiry' });
    expect(mockApprove).toHaveBeenCalledTimes(1);
    expect(mockApprove).toHaveBeenCalledWith('o1', EXPIRY_APPROVER, 'auto_timeout');
    expect(extensionCalls()).toHaveLength(0);
  });

  it('X5: flag OFF after a stop -> the sweep approves and replays nothing the flag held (expires them instead)', async () => {
    findAll.mockResolvedValue([]);
    await sweepExpiredApprovalRequests(NOW);
    expect(heldExpiryCalls()).toHaveLength(1);
    expect(mockApprove).not.toHaveBeenCalled();
  });

  it.each([
    ['ON', () => strict.mockResolvedValue(true)],
    ['UNREADABLE', () => strict.mockRejectedValue(new Error('db down'))],
  ])('flag %s: expires flag-held rows, gives expired rows a fresh 4 h window, decides NOTHING', async (_label, set) => {
    set();

    const result = await sweepExpiredApprovalRequests(NOW);

    expect(heldExpiryCalls()).toHaveLength(1);
    expect(extensionCalls()).toHaveLength(1);
    const [values, opts] = extensionCalls()[0];
    expect(opts.where.status).toBe('pending');
    expect(opts.where.expires_at).toBeDefined();
    expect((values.expires_at as Date).getTime()).toBe(NOW.getTime() + APPROVAL_REVIEW_WINDOW_MS);
    expect(findAll).not.toHaveBeenCalled();
    expect(mockApprove).not.toHaveBeenCalled();
    expect(decisionCalls()).toHaveLength(0);
    expect(result.held).toBe(true);
  });

  it('flag ON: an expired OUTBOUND row is neither rejected nor approved; it waits for the stop to end', async () => {
    strict.mockResolvedValue(true);
    findAll.mockResolvedValue([{ id: 'o1', action: 'reese_dm_reply' }]);

    const result = await sweepExpiredApprovalRequests(NOW);

    expect(decisionCalls()).toHaveLength(0);
    expect(mockApprove).not.toHaveBeenCalled();
    expect(result.rejected).toEqual([]);
  });

  it('turned ON partway: approve returns blocked_by_kill_switch on row 2 of 3, so row 3 is never attempted', async () => {
    findAll.mockResolvedValue([{ id: 'r1', action: INTERNAL }, { id: 'r2', action: INTERNAL }, { id: 'r3', action: INTERNAL }]);
    mockApprove
      .mockResolvedValueOnce({ outcome: 'approved' })
      .mockResolvedValueOnce({ outcome: 'blocked_by_kill_switch' });

    const result = await sweepExpiredApprovalRequests(NOW);

    expect(mockApprove.mock.calls.map((c) => c[0])).toEqual(['r1', 'r2']);
    expect(result.approved).toEqual(['r1']);
    expect(result.skipped).toEqual(['r2']);
  });

  it('an unreadable flag seen partway also ends the loop', async () => {
    findAll.mockResolvedValue([{ id: 'r1', action: INTERNAL }, { id: 'r2', action: INTERNAL }]);
    mockApprove.mockResolvedValueOnce({ outcome: 'kill_switch_unreadable' });
    await sweepExpiredApprovalRequests(NOW);
    expect(mockApprove).toHaveBeenCalledTimes(1);
  });

  it('one approve throwing does not stop the others, and is logged with an error_class', async () => {
    findAll.mockResolvedValue([{ id: 'r1', action: INTERNAL }, { id: 'r2', action: INTERNAL }]);
    mockApprove.mockRejectedValueOnce(new Error('boom'));

    const result = await sweepExpiredApprovalRequests(NOW);

    expect(mockApprove).toHaveBeenCalledTimes(2);
    expect(result.failed).toEqual(['r1']);
    const lines = (console.error as jest.Mock).mock.calls.map((c) => String(c[0]));
    expect(lines.some((l) => l.includes('"event":"expiry_decision_failed"') && l.includes('"error_class"'))).toBe(true);
  });

  it('idempotent: running twice during a stop makes the same writes and decides nothing', async () => {
    strict.mockResolvedValue(true);
    await sweepExpiredApprovalRequests(NOW);
    const first = update.mock.calls.map(([v, o]) => [Object.keys(v).sort(), Object.keys(o.where).sort(), o.where.reason_code]);
    update.mockClear();
    await sweepExpiredApprovalRequests(NOW);
    const second = update.mock.calls.map(([v, o]) => [Object.keys(v).sort(), Object.keys(o.where).sort(), o.where.reason_code]);
    expect(second).toEqual(first);
    expect(mockApprove).not.toHaveBeenCalled();
  });
});
