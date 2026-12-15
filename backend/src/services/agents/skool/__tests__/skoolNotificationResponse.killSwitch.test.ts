/**
 * Stop-guard R3 (D9): automated Skool DM replies stop on the kill switch.
 * Stateless sender (X5): nothing is written on a block; no browser, no AI generation, no Enter.
 */
const mockStrict = jest.fn();
jest.mock('../../../launchSafety', () => ({
  isKillSwitchActive: jest.fn(async () => false),
  isKillSwitchActiveStrict: (...a: unknown[]) => mockStrict(...a),
}));

const mockCreate = jest.fn(async () => ({ choices: [{ message: { content: 'Start with one small workflow you own.' } }] }));
jest.mock('../../../openaiInstrumented', () => ({ getInstrumentedOpenAI: () => ({ chat: { completions: { create: mockCreate } } }) }));
jest.mock('../skoolPlatformStrategy', () => ({ getSystemPrompt: () => 'system' }));

const mockPress = jest.fn(async () => undefined);
const mockEl = { isVisible: jest.fn(async () => true), click: jest.fn(async () => undefined), fill: jest.fn(async () => undefined) };
const mockEvaluate = jest.fn();
const mockPage = {
  goto: jest.fn(async () => undefined), fill: jest.fn(async () => undefined), click: jest.fn(async () => undefined),
  waitForTimeout: jest.fn(async () => undefined), url: () => 'https://www.skool.com/home',
  mouse: { click: jest.fn(async () => undefined) }, keyboard: { press: mockPress },
  locator: () => ({ first: () => mockEl }), evaluate: mockEvaluate,
};
const mockLaunch = jest.fn(async () => ({ newPage: async () => mockPage, close: jest.fn(async () => undefined) }));
jest.mock('playwright', () => ({ chromium: { launch: (...a: unknown[]) => (mockLaunch as any)(...a) } }));

import { runSkoolNotificationResponse } from '../skoolNotificationResponseAgent';

let spies: jest.SpyInstance[] = [];
const savedEnabled = process.env.SKOOL_ENABLED;
beforeEach(() => {
  jest.clearAllMocks();
  mockStrict.mockReset();
  process.env.SKOOL_ENABLED = 'true';
  // notifications, DM list, profile link, last message in the chat
  mockEvaluate.mockReset()
    .mockResolvedValueOnce([])
    .mockResolvedValueOnce([{ author: 'Member One', unread: true }])
    .mockResolvedValueOnce('https://www.skool.com/@member-one')
    .mockResolvedValueOnce('how do I get started with agents?');
  spies = (['warn', 'error', 'log'] as const).map((m) => jest.spyOn(console, m).mockImplementation(() => undefined));
});
afterEach(() => spies.forEach((s) => s.mockRestore()));
afterAll(() => { if (savedEnabled === undefined) delete process.env.SKOOL_ENABLED; else process.env.SKOOL_ENABLED = savedEnabled; });

it.each([
  ['on', () => mockStrict.mockResolvedValue(true)],
  ['unreadable', () => mockStrict.mockRejectedValue(new Error('db down'))],
])('flag %s: no browser launch, no login, no reply', async (_n, arrange) => {
  arrange();
  const r = await runSkoolNotificationResponse();
  expect(mockLaunch).not.toHaveBeenCalled();
  expect(r.replied).toBe(0);
});

it('flag on before generation: no AI call, no Enter', async () => {
  mockStrict.mockResolvedValueOnce(false).mockResolvedValue(true);
  const r = await runSkoolNotificationResponse();
  expect(mockCreate).not.toHaveBeenCalled();
  expect(mockPress).not.toHaveBeenCalled();
  expect(r.replied).toBe(0);
});

it('flag on just before Enter: the DM is not sent', async () => {
  mockStrict.mockResolvedValueOnce(false).mockResolvedValueOnce(false).mockResolvedValue(true);
  const r = await runSkoolNotificationResponse();
  expect(mockCreate).toHaveBeenCalledTimes(1);
  expect(mockPress).not.toHaveBeenCalled();
  expect(r.replied).toBe(0);
});

it('flag off: the DM reply is sent (regression)', async () => {
  mockStrict.mockResolvedValue(false);
  const r = await runSkoolNotificationResponse();
  expect(mockPress).toHaveBeenCalledWith('Enter');
  expect(r.replied).toBe(1);
});
