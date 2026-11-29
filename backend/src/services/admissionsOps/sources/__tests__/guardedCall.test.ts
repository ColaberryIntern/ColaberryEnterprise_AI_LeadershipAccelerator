import { Guard, type GuardConfig } from '../guardedCall';
import { SourceError } from '../sourceTypes';

/** AO3.1 every source call: timeout, capped retry on the retryable classes only, and the circuit breaker. */
const CFG: GuardConfig = { timeoutMs: 50, retries: 2, backoffMs: [5, 15], failureThreshold: 3, cooldownMs: 1_000 };
function clock() {
  let t = 0;
  const sleeps: number[] = [];
  return { now: () => t, sleep: async (ms: number) => { sleeps.push(ms); }, advance: (ms: number) => { t += ms; }, sleeps };
}
const fail = (cls: SourceError['error_class']) => () => Promise.reject(new SourceError(cls, 'x', 'ghl'));

describe('AO3.1 Guard', () => {
  it('happy: returns the value and stays CLOSED', async () => {
    const g = new Guard('ghl', CFG, clock());
    await expect(g.call('read', async () => 42)).resolves.toBe(42);
    expect(g.state()).toBe('CLOSED');
  });

  it('a hung call becomes a TimeoutError, never a hang', async () => {
    const g = new Guard('ghl', { ...CFG, retries: 0 }, clock());
    await expect(g.call('read', () => new Promise(() => undefined))).rejects.toMatchObject({ error_class: 'TimeoutError' });
  });

  it('retries a retryable failure at most `retries` times with the backoff curve, then gives up', async () => {
    const c = clock();
    const g = new Guard('ghl', CFG, c);
    const fn = jest.fn(fail('UpstreamUnavailable'));
    await expect(g.call('read', fn)).rejects.toMatchObject({ error_class: 'UpstreamUnavailable' });
    expect(fn).toHaveBeenCalledTimes(3);
    expect(c.sleeps).toEqual([5, 15]);
  });

  it('recovers when a retry succeeds', async () => {
    const g = new Guard('ghl', CFG, clock());
    const fn = jest.fn().mockRejectedValueOnce(new SourceError('TimeoutError', 't', 'ghl')).mockResolvedValueOnce('ok');
    await expect(g.call('read', fn)).resolves.toBe('ok');
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it('does not retry an auth or contract failure, and wraps an unknown error as UpstreamUnavailable', async () => {
    for (const cls of ['AuthError', 'ContractViolation'] as const) {
      const fn = jest.fn(fail(cls));
      await expect(new Guard('ghl', CFG, clock()).call('read', fn)).rejects.toMatchObject({ error_class: cls });
      expect(fn).toHaveBeenCalledTimes(1);
    }
    await expect(new Guard('ghl', { ...CFG, retries: 0 }, clock()).call('read', () => Promise.reject(new Error('socket hang up'))))
      .rejects.toMatchObject({ error_class: 'UpstreamUnavailable', system: 'ghl' });
  });

  it('opens after the threshold, fails fast while open, lets one trial through after the cooldown, and closes on success', async () => {
    const c = clock();
    const g = new Guard('ghl', { ...CFG, retries: 0 }, c);
    for (let i = 0; i < 3; i++) await expect(g.call('read', fail('AuthError'))).rejects.toBeTruthy();
    expect(g.state()).toBe('OPEN');
    const never = jest.fn(async () => 'x');
    await expect(g.call('read', never)).rejects.toMatchObject({ error_class: 'CircuitOpen' });
    expect(never).not.toHaveBeenCalled();
    c.advance(1_000);
    expect(g.state()).toBe('HALF_OPEN');
    await expect(g.call('read', async () => 'back')).resolves.toBe('back');
    expect(g.state()).toBe('CLOSED');
  });

  it('leaves no timer behind, including when a source throws synchronously', async () => {
    jest.useFakeTimers();
    try {
      const g = new Guard('ghl', { ...CFG, retries: 0 }, clock());
      await expect(g.call('read', async () => 'ok')).resolves.toBe('ok');
      expect(jest.getTimerCount()).toBe(0);
      await expect(g.call('read', () => { throw new Error('sync boom'); })).rejects.toMatchObject({ error_class: 'UpstreamUnavailable' });
      expect(jest.getTimerCount()).toBe(0);
    } finally {
      jest.useRealTimers();
    }
  });

  it('a failed trial re-opens the circuit', async () => {
    const c = clock();
    const g = new Guard('ghl', { ...CFG, retries: 0 }, c);
    for (let i = 0; i < 3; i++) await expect(g.call('read', fail('AuthError'))).rejects.toBeTruthy();
    c.advance(1_000);
    await expect(g.call('read', fail('AuthError'))).rejects.toMatchObject({ error_class: 'AuthError' });
    expect(g.state()).toBe('OPEN');
  });
});
