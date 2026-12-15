/**
 * Stop-guard R3 for Playwright posting: the switch is read before any session row or browser,
 * and again immediately before each submit. A hold closes the browser but is NOT a session
 * failure: no 'crashed' status and no health_score penalty.
 */
const mockStrict = jest.fn();
jest.mock('../../../launchSafety', () => ({
  isKillSwitchActive: jest.fn(async () => false),
  isKillSwitchActiveStrict: (...a: unknown[]) => mockStrict(...a),
}));

const mockEvaluate = jest.fn();
const mockKeyboard = { type: jest.fn(async () => undefined), press: jest.fn(async () => undefined) };
const mockPage = {
  addInitScript: jest.fn(async () => undefined), goto: jest.fn(async () => undefined), evaluate: mockEvaluate,
  keyboard: mockKeyboard, isClosed: () => false, screenshot: jest.fn(async () => undefined), url: () => 'https://x/posts/1',
  locator: jest.fn(), getByPlaceholder: jest.fn(), getByRole: jest.fn(), getByText: jest.fn(),
};
const mockContext = { pages: () => [mockPage], newPage: jest.fn(), addCookies: jest.fn(async () => undefined), close: jest.fn(async () => undefined) };
jest.mock('playwright', () => ({ chromium: { launchPersistentContext: jest.fn(async () => mockContext) } }));

const mockSession = { id: 'sess-1', health_score: 1, errors: [], pages_visited: 0, actions_performed: 0, update: jest.fn(async () => undefined) };
jest.mock('../../../../models/OpenclawSession', () => ({
  __esModule: true,
  default: { findOne: jest.fn(async () => mockSession), create: jest.fn(async () => mockSession) },
}));
jest.mock('../openclawFacebookService', () => ({ getFacebookCookiesForBrowser: jest.fn(async () => []) }));
jest.mock('../openclawRedditService', () => ({ getRedditCookiesForBrowser: jest.fn(async () => []) }));
jest.mock('../openclawBrowserShared', () => ({
  ...jest.requireActual('../openclawBrowserShared'),
  randomDelay: jest.fn(async () => undefined),
  clearStaleLocks: jest.fn(async () => undefined),
}));
jest.mock('fs/promises', () => ({ __esModule: true, default: { mkdir: jest.fn(async () => undefined), unlink: jest.fn(async () => undefined) } }));

import { chromium } from 'playwright';
import OpenclawSession from '../../../../models/OpenclawSession';
import { postViaBrowser } from '../openclawBrowserPostingService';
import { isPostingBlocked } from '../../../socialPostingGuard';

const CONFIG = { headless: true, screenshot_on_post: false, min_delay_ms: 1, max_delay_ms: 2 };
const launch = chromium.launchPersistentContext as jest.Mock;

function expectNoSessionPenalty() {
  for (const [patch] of mockSession.update.mock.calls as unknown as Array<[Record<string, unknown>]>) {
    expect(patch.session_status).not.toBe('crashed');
    expect(patch).not.toHaveProperty('health_score');
  }
}

let spies: jest.SpyInstance[] = [];
beforeEach(() => {
  jest.clearAllMocks();
  mockStrict.mockReset();
  spies = (['warn', 'error', 'log'] as const).map((m) => jest.spyOn(console, m).mockImplementation(() => undefined));
});
afterEach(() => spies.forEach((s) => s.mockRestore()));

it.each(['devto', 'facebook_groups', 'reddit'])('%s: flag on -> throws before any session row or browser', async (platform) => {
  mockStrict.mockResolvedValue(true);
  const err = await postViaBrowser(platform, 'https://x/posts/1', 'hi', CONFIG).catch((e) => e);
  expect(isPostingBlocked(err)).toBe(true);
  expect(launch).not.toHaveBeenCalled();
  expect(OpenclawSession.findOne).not.toHaveBeenCalled();
  expect(OpenclawSession.create).not.toHaveBeenCalled();
});

it('devto: flag on just before the submit -> the POST evaluate never runs, no session penalty, context closed', async () => {
  mockStrict.mockResolvedValueOnce(false).mockResolvedValue(true);
  mockEvaluate
    .mockResolvedValueOnce({ user: { id: 1, name: 'n', username: 'u' }, token: 'csrf' })
    .mockResolvedValueOnce('123');
  const err = await postViaBrowser('devto', 'https://dev.to/a/b', 'hi', CONFIG).catch((e) => e);
  expect(isPostingBlocked(err)).toBe(true);
  expect(mockEvaluate).toHaveBeenCalledTimes(2); // auth + article id; the comment POST is the 3rd
  expectNoSessionPenalty();
  expect(mockContext.close).toHaveBeenCalled();
});

it('facebook comment: flag on just before Enter -> Enter is never pressed, no session penalty', async () => {
  mockStrict.mockResolvedValueOnce(false).mockResolvedValue(true);
  mockEvaluate.mockResolvedValueOnce(true) /* logged in */.mockResolvedValueOnce(undefined) /* scroll */.mockResolvedValueOnce(true) /* comment box */;
  const err = await postViaBrowser('facebook_groups', 'https://facebook.com/groups/g/posts/1', 'hi', CONFIG).catch((e) => e);
  expect(isPostingBlocked(err)).toBe(true);
  expect(mockKeyboard.type).toHaveBeenCalled();
  expect(mockKeyboard.press).not.toHaveBeenCalled();
  expectNoSessionPenalty();
  expect(mockContext.close).toHaveBeenCalled();
});

it('reddit: flag on just before the submit click -> the click evaluate never runs, no session penalty', async () => {
  mockStrict.mockResolvedValueOnce(false).mockResolvedValue(true);
  mockEvaluate.mockResolvedValueOnce(true) /* logged in */.mockResolvedValueOnce(true) /* comment box */;
  const err = await postViaBrowser('reddit', 'https://www.reddit.com/r/x/comments/1/t', 'hi', CONFIG).catch((e) => e);
  expect(isPostingBlocked(err)).toBe(true);
  expect(mockEvaluate).toHaveBeenCalledTimes(2);
  expectNoSessionPenalty();
  expect(mockContext.close).toHaveBeenCalled();
});

it('a real failure still marks the session (regression)', async () => {
  mockStrict.mockResolvedValue(false);
  mockEvaluate.mockResolvedValueOnce({ user: null, token: null });
  const err = await postViaBrowser('devto', 'https://dev.to/a/b', 'hi', CONFIG).catch((e) => e);
  expect(isPostingBlocked(err)).toBe(false);
  expect(mockSession.update).toHaveBeenCalledWith(expect.objectContaining({ health_score: expect.any(Number) }));
});
