/**
 * Stop guard R4 on the REAL `autoDeliver` (Maya's email auto-reply, trace row 16).
 *
 * The service tests inject their own deps, so the real claim-and-deliver path was not covered.
 * This drives it with the model, the delivery function and the stop mocked at the module edge.
 *
 *   stop A (before the claim): the pending row becomes `withdrawn` / `kill_switch`, it is never
 *   claimed (`sending`) and never delivered.
 *   stop B (inside delivery): the claimed row becomes `withdrawn` / `kill_switch`, never `failed`.
 *   Flag off releases nothing: a withdrawn row is not `pending_approval`, so a later run cannot claim it.
 */
const mockUpdate = jest.fn();
const mockFindByPk = jest.fn();
jest.mock('../../../models/MayaOutboundApproval', () => ({
  __esModule: true,
  default: { update: (...a: unknown[]) => mockUpdate(...a), findByPk: (...a: unknown[]) => mockFindByPk(...a) },
}));
const mockDeliver = jest.fn();
jest.mock('../mayaOutboundDelivery', () => ({ deliverOutboundRow: (...a: unknown[]) => mockDeliver(...a) }));
jest.mock('../../automatedSendStop', () => require('../../__tests__/helpers/automatedSendStopDouble').automatedSendStopModule());
jest.mock('../../../utils/errorClassifier', () => ({ classifyError: () => 'SendError' }));

import { __mayaReplyDraftDepsForTests } from '../mayaReplyDraftService';
import { stopDouble, CLEAR, ON, UNREADABLE, AutomatedSendBlockedErrorDouble } from '../../__tests__/helpers/automatedSendStopDouble';

const statusesWritten = () => mockUpdate.mock.calls.map((c) => (c[0] as { status: string }).status);

beforeEach(() => {
  jest.clearAllMocks();
  stopDouble.reset();
  mockUpdate.mockResolvedValue([1]);
  mockFindByPk.mockResolvedValue({ id: 'q-1', channel: 'email' });
  mockDeliver.mockResolvedValue(undefined);
});

describe('real autoDeliver and the automated-send stop', () => {
  it('clear: claims and delivers', async () => {
    stopDouble.always(CLEAR);
    await expect(__mayaReplyDraftDepsForTests().autoDeliver('q-1')).resolves.toEqual({ ok: true, status: 'sent' });
    expect(statusesWritten()).toEqual(['sending', 'sent']);
  });

  it.each([['flag on', ON], ['unreadable', UNREADABLE]])('stop A (%s): withdrawn/kill_switch before any claim, nothing delivered', async (_l, v) => {
    stopDouble.always(v);
    const r = await __mayaReplyDraftDepsForTests().autoDeliver('q-1');
    expect(r).toEqual({ ok: false, status: 'held_kill_switch' });
    expect(mockUpdate).toHaveBeenCalledTimes(1);
    expect(mockUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'withdrawn', failure_reason: 'kill_switch' }),
      { where: { id: 'q-1', status: 'pending_approval' } },
    );
    expect(mockDeliver).not.toHaveBeenCalled();
  });

  it('stop B inside delivery: the claimed row is withdrawn/kill_switch, never failed', async () => {
    stopDouble.always(CLEAR);
    mockDeliver.mockRejectedValueOnce(new AutomatedSendBlockedErrorDouble('outbound_queue', 'flag_on'));
    const r = await __mayaReplyDraftDepsForTests().autoDeliver('q-1');
    expect(r).toEqual({ ok: false, status: 'held_kill_switch' });
    expect(statusesWritten()).toEqual(['sending', 'withdrawn']);
    expect(mockUpdate.mock.calls[1][1]).toEqual({ where: { id: 'q-1', status: 'sending' } });
  });

  it('flag off releases nothing: a withdrawn row cannot be claimed by a later run', async () => {
    stopDouble.always(ON);
    await __mayaReplyDraftDepsForTests().autoDeliver('q-1');
    stopDouble.always(CLEAR);
    mockUpdate.mockResolvedValueOnce([0]); // the conditional claim finds no pending_approval row
    const r = await __mayaReplyDraftDepsForTests().autoDeliver('q-1');
    expect(r).toEqual({ ok: false, status: 'not_pending' });
    expect(mockDeliver).not.toHaveBeenCalled();
  });
});
