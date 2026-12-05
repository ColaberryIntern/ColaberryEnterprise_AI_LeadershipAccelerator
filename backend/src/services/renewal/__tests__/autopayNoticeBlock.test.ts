/**
 * Autopay notice during a PaySimple block (2026-12-03: Cloudflare blocked our server for
 * days). The notice needs the gateway's next charge date; with the block cooldown open it
 * must not call PaySimple at all, and must send nothing, the same as a failed gateway read.
 */
const query = jest.fn();
const apiRequest = jest.fn();
const sendMail = jest.fn();

jest.mock('../../../config/database', () => ({ sequelize: { query: (...a: unknown[]) => query(...a) } }));
jest.mock('../../paysimpleService', () => ({ apiRequest: (...a: unknown[]) => apiRequest(...a) }));
jest.mock('../renewalReminderService', () => ({
  ledgerExists: jest.fn(async () => true),
  buildTransport: jest.fn(() => ({ sendMail })),
  guardedSend: jest.fn(),
}));

import { runAutopayNotices } from '../autopayNotice';
import { recordPaysimpleResponse, resetPaysimpleBlockGuard } from '../../paysimpleBlockGuard';

const ROW = { subscription_id: 's1', enrollment_id: 'e1', full_name: 'Ada', email: 'ada@x.io', plan: 'monthly', amount_cents: 19900, schedule_id: '45119' };

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(console, 'log').mockImplementation(() => undefined);
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  query.mockResolvedValue([ROW]);
});
afterEach(() => { resetPaysimpleBlockGuard(); jest.restoreAllMocks(); });

it('with the block cooldown open, never calls PaySimple and sends nothing', async () => {
  recordPaysimpleResponse(403, '<title>Attention Required! | Cloudflare</title> Sorry, you have been blocked');
  const r = await runAutopayNotices({ send: true });
  expect(apiRequest).not.toHaveBeenCalled();
  expect(sendMail).not.toHaveBeenCalled();
  expect(r.sent).toBe(0);
  expect(r.considered).toBe(1);
  const logged = (console.log as jest.Mock).mock.calls.map((c) => String(c[0])).join('\n');
  expect(logged).toMatch(/gateway_unavailable/);
});

it('without a block, it does read the gateway (the guard is not always on)', async () => {
  apiRequest.mockResolvedValue([]);
  await runAutopayNotices({ send: false });
  expect(apiRequest).toHaveBeenCalled();
});
