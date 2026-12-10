/**
 * bcTimeBudget (CC-20261205-sch1): the one time budget and error naming the board's Basecamp code shares.
 * The three rule sets its callers kept are pinned here, so moving a caller onto it cannot change what it logs.
 */
import { within, FeedTimeout, errorClassOf } from '../bcTimeBudget';

describe('within', () => {
  afterEach(() => jest.useRealTimers());

  it('passes the answer through and clears its timer', async () => {
    jest.useFakeTimers();
    await expect(within(Promise.resolve(7), 1000)).resolves.toBe(7);
    expect(jest.getTimerCount()).toBe(0);
  });

  it('passes a rejection through as it is', async () => {
    const boom = Object.assign(new Error('x'), { name: 'AuthError' });
    await expect(within(Promise.reject(boom), 1000)).rejects.toBe(boom);
  });

  it('over budget: a FeedTimeout named TimeoutError, or the caller\'s own error', async () => {
    jest.useFakeTimers();
    const never = new Promise<number>(() => {});
    const a = within(never, 50); jest.advanceTimersByTime(50);
    await expect(a).rejects.toBeInstanceOf(FeedTimeout);
    const b = within(never, 50); jest.advanceTimersByTime(49); jest.advanceTimersByTime(1);
    await expect(b).rejects.toMatchObject({ name: 'TimeoutError', message: 'Basecamp read over budget' });
    const c = within(never, 50, () => new FeedTimeout('gov progress read timed out')); jest.advanceTimersByTime(50);
    await expect(c).rejects.toMatchObject({ name: 'TimeoutError', message: 'gov progress read timed out' });
  });

  it('just under budget still answers', async () => {
    jest.useFakeTimers();
    let done: (v: string) => void = () => {};
    const p = within(new Promise<string>((r) => { done = r; }), 50);
    jest.advanceTimersByTime(49); done('ok');
    await expect(p).resolves.toBe('ok');
  });
});

describe('errorClassOf: each caller keeps its rules', () => {
  const plain = new Error('https://3.basecamp.com/secret-url');
  const both = Object.assign(new Error('m'), { error_class: 'RateLimitError', errorClass: 'AuthError', name: 'X' });
  const camel = Object.assign(new Error('m'), { errorClass: 'AuthError' });
  const named = Object.assign(new Error('m'), { name: 'TimeoutError' });

  it('defaults (intakeProgressPoster, intakeBriefPost): error_class, errorClass, name, UnknownError', () => {
    expect(errorClassOf(both)).toBe('RateLimitError');
    expect(errorClassOf(camel)).toBe('AuthError');
    expect(errorClassOf(named)).toBe('TimeoutError');
    expect(errorClassOf(plain)).toBe('Error');
    expect(errorClassOf(null)).toBe('UnknownError');
    expect(errorClassOf({})).toBe('UnknownError');
  });

  it('snake:false (govBcFeed, govProgressPoster): error_class is not read', () => {
    expect(errorClassOf(both, { snake: false })).toBe('AuthError');
    expect(errorClassOf({ error_class: 'RateLimitError' }, { snake: false })).toBe('UnknownError');
    expect(errorClassOf(plain, { snake: false })).toBe('Error');
  });

  it('plainError:false + fallback (intakeBcFeed): a bare Error is not a class', () => {
    const o = { plainError: false, fallback: 'UpstreamUnavailable' };
    expect(errorClassOf(plain, o)).toBe('UpstreamUnavailable');
    expect(errorClassOf(named, o)).toBe('TimeoutError');
    expect(errorClassOf(both, o)).toBe('RateLimitError');
    expect(errorClassOf(undefined, o)).toBe('UpstreamUnavailable');
  });

  it('never returns the message', () => {
    for (const o of [{}, { snake: false }, { plainError: false }]) expect(errorClassOf(plain, o)).not.toMatch(/basecamp/);
  });
});
