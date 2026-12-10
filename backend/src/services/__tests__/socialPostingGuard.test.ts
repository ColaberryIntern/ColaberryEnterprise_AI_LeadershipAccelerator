/**
 * socialPostingGuard (stop-guard R3): the social vocabulary over the shared strict reader (X1).
 * Off -> allowed; on -> blocked; unreadable -> blocked and never throws.
 */
const mockStrict = jest.fn();
jest.mock('../launchSafety', () => ({
  isKillSwitchActive: jest.fn(async () => false),
  isKillSwitchActiveStrict: (...a: unknown[]) => mockStrict(...a),
}));

import {
  checkSocialPosting, assertSocialPostingAllowed, isPostingBlocked, socialPostingBlocked,
} from '../socialPostingGuard';
import { AutomatedSendBlockedError } from '../automatedSendStop';

let warn: jest.SpyInstance;
let error: jest.SpyInstance;
beforeEach(() => {
  mockStrict.mockReset();
  warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  error = jest.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => { warn.mockRestore(); error.mockRestore(); });

describe('checkSocialPosting', () => {
  it('flag off: allowed, no hold logged', async () => {
    mockStrict.mockResolvedValue(false);
    await expect(checkSocialPosting('devto', 'before_submit')).resolves.toEqual({ allowed: true });
    expect(warn).not.toHaveBeenCalled();
  });

  it('flag on: blocked with cause flag_on and one structured hold line', async () => {
    mockStrict.mockResolvedValue(true);
    await expect(checkSocialPosting('reddit', 'before_submit')).resolves.toEqual({ allowed: false, cause: 'flag_on' });
    expect(warn).toHaveBeenCalledTimes(1);
    const line = JSON.parse(warn.mock.calls[0][0]);
    expect(line).toMatchObject({ event: 'social_post_held', error_class: 'AutomatedSendBlocked', context: { platform: 'reddit', stage: 'before_submit', cause: 'flag_on' } });
  });

  it('unreadable flag: blocked (fail closed) and never throws', async () => {
    mockStrict.mockRejectedValue(new Error('db down'));
    await expect(checkSocialPosting('skool', 'before_claim')).resolves.toEqual({ allowed: false, cause: 'unreadable' });
  });
});

describe('assertSocialPostingAllowed / isPostingBlocked', () => {
  it('throws AutomatedSendBlockedError when stopped, resolves when clear', async () => {
    mockStrict.mockResolvedValue(true);
    const err = await assertSocialPostingAllowed('devto', 'before_submit').catch((e) => e);
    expect(err).toBeInstanceOf(AutomatedSendBlockedError);
    expect(err.cause_code).toBe('flag_on');
    expect(isPostingBlocked(err)).toBe(true);
    mockStrict.mockResolvedValue(false);
    await expect(assertSocialPostingAllowed('devto', 'before_submit')).resolves.toBeUndefined();
  });

  it('isPostingBlocked is false for ordinary errors', () => {
    expect(isPostingBlocked(new Error('Comment POST failed (500)'))).toBe(false);
    expect(isPostingBlocked(undefined)).toBe(false);
  });
});

describe('socialPostingBlocked (publishing worker dep)', () => {
  it('true for on and for unreadable, false for off', async () => {
    mockStrict.mockResolvedValue(true);
    await expect(socialPostingBlocked()).resolves.toBe(true);
    mockStrict.mockRejectedValue(new Error('timeout'));
    await expect(socialPostingBlocked()).resolves.toBe(true);
    mockStrict.mockResolvedValue(false);
    await expect(socialPostingBlocked()).resolves.toBe(false);
  });
});
