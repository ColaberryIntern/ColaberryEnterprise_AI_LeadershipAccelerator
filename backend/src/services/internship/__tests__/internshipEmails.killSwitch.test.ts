/**
 * Stop guard R4: the internship decision email reads the STRICT stop. Before R4 it used the
 * lenient `isKillSwitchActive()`, which answered "off" when the switch could not be read.
 * Stateless (X5): a held decision email writes no ledger row, so nothing is released later.
 */
const mockGuardedSendMail = jest.fn(async () => ({ messageId: 'M1' }));
jest.mock('../../emailService', () => ({
  guardedSendMail: (...a: unknown[]) => mockGuardedSendMail(...(a as [])),
}));
const mockSendOnce = jest.fn(async (_id: unknown, send: () => Promise<{ ok: boolean; messageId?: string }>) => {
  const r = await send();
  return r.ok ? { outcome: 'sent', messageId: r.messageId, idempotencyKey: 'k' } : { outcome: 'failed' };
});
jest.mock('../../email/idempotentSend', () => ({
  sendOnce: (...a: unknown[]) => (mockSendOnce as any)(...a),
}));
jest.mock('../../automatedSendStop', () =>
  require('../../__tests__/helpers/automatedSendStopDouble').automatedSendStopModule());

import { sendDecisionEmail } from '../internshipEmails';
import { stopDouble, CLEAR, ON, UNREADABLE } from '../../__tests__/helpers/automatedSendStopDouble';

const params = {
  template: 'decision_rejected' as const,
  to: 'ada@example.com',
  firstName: 'Ada',
  applicationId: 'app-1',
  reasonCode: 'experience_gap' as const,
  nowMs: Date.UTC(2026, 8, 9),
};

beforeEach(() => {
  jest.clearAllMocks();
  stopDouble.reset();
  stopDouble.always(CLEAR);
});

describe('sendDecisionEmail and the automated-send stop', () => {
  it('sends when the stop is clear', async () => {
    const out: any = await sendDecisionEmail(params);
    expect(out.outcome).toBe('sent');
    expect(mockGuardedSendMail).toHaveBeenCalledTimes(1);
  });

  it.each([['flag on', ON], ['unreadable', UNREADABLE]])('%s: skipped, no ledger claim, no send', async (_l, v) => {
    stopDouble.always(v);
    const out: any = await sendDecisionEmail(params);
    expect(out).toMatchObject({ outcome: 'skipped', reason: 'kill_switch_active' });
    expect(mockSendOnce).not.toHaveBeenCalled();
    expect(mockGuardedSendMail).not.toHaveBeenCalled();
  });
});
