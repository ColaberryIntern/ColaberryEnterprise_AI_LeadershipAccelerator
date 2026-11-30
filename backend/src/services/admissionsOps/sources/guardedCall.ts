/**
 * Every call to a source goes through here (AO3.1, CLAUDE.md "Required for every external boundary"):
 *   timeout       each attempt is cut off at `timeoutMs` (default 10 s) and becomes a TimeoutError, never a hang;
 *   retry         only TimeoutError and UpstreamUnavailable are retried, at most `retries` times (default 2), with
 *                 backoff 500 ms then 1,500 ms; AuthError and ContractViolation fail at once;
 *   breaker       after `failureThreshold` consecutive failures (default 5) the circuit OPENS and calls fail fast with
 *                 CircuitOpen for `cooldownMs` (default 60 s); then ONE trial call is let through (HALF_OPEN): success
 *                 closes it, failure re-opens it. Same states as services/agents/openclaw/openclawCircuitBreaker.ts.
 * The breaker is per process and per system: a source that is down on one replica is retried there, not elsewhere.
 * Clock and sleep are injected so the behaviour is tested without waiting.
 */
import { RETRYABLE, SourceError, type SystemId } from './sourceTypes';

export type CircuitState = 'CLOSED' | 'OPEN' | 'HALF_OPEN';
export interface GuardConfig { timeoutMs: number; retries: number; backoffMs: number[]; failureThreshold: number; cooldownMs: number }
export const DEFAULT_GUARD: GuardConfig = { timeoutMs: 10_000, retries: 2, backoffMs: [500, 1_500], failureThreshold: 5, cooldownMs: 60_000 };

interface Clock { now(): number; sleep(ms: number): Promise<void> }
const realClock: Clock = { now: () => Date.now(), sleep: (ms) => new Promise((r) => setTimeout(r, ms)) };

export class Guard {
  private failures = 0;
  private openedAt: number | null = null;
  private trialInFlight = false;

  constructor(readonly system: SystemId, private readonly cfg: GuardConfig = DEFAULT_GUARD, private readonly clock: Clock = realClock) {}

  state(): CircuitState {
    if (this.openedAt === null) return 'CLOSED';
    return this.clock.now() - this.openedAt >= this.cfg.cooldownMs ? 'HALF_OPEN' : 'OPEN';
  }

  async call<T>(op: string, fn: () => Promise<T>): Promise<T> {
    const st = this.state();
    if (st === 'OPEN' || (st === 'HALF_OPEN' && this.trialInFlight)) {
      throw new SourceError('CircuitOpen', `${this.system} is failing; not calling it for now (${op})`, this.system);
    }
    if (st === 'HALF_OPEN') this.trialInFlight = true;
    try {
      const out = await this.withRetry(op, fn);
      this.failures = 0; this.openedAt = null;
      return out;
    } catch (err) {
      this.failures += 1;
      if (st === 'HALF_OPEN' || this.failures >= this.cfg.failureThreshold) this.openedAt = this.clock.now();
      throw err;
    } finally {
      if (st === 'HALF_OPEN') this.trialInFlight = false;
    }
  }

  private async withRetry<T>(op: string, fn: () => Promise<T>): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      try {
        return await this.withTimeout(op, fn);
      } catch (err) {
        const e = err instanceof SourceError ? err : new SourceError('UpstreamUnavailable', String((err as Error)?.message ?? err), this.system);
        if (!RETRYABLE.has(e.error_class) || attempt >= this.cfg.retries) throw e;
        await this.clock.sleep(this.cfg.backoffMs[Math.min(attempt, this.cfg.backoffMs.length - 1)]);
      }
    }
  }

  private withTimeout<T>(op: string, fn: () => Promise<T>): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const t = setTimeout(() => reject(new SourceError('TimeoutError', `${this.system} ${op} took over ${this.cfg.timeoutMs} ms`, this.system)), this.cfg.timeoutMs);
      // Promise.resolve().then(fn): a source that throws synchronously still clears the timer.
      Promise.resolve().then(fn).then((v) => { clearTimeout(t); resolve(v); }, (e) => { clearTimeout(t); reject(e); });
    });
  }
}
