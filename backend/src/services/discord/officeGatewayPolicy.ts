/**
 * WC3.1 (CC-20261205-sch1): the pure rules the Work Connect office's Discord gateway client follows. No I/O here.
 *
 *   INTENTS          Guilds (1) + Guild Voice States (128) = 129. Read-only presence: no message content, no members intent.
 *   backoffMs(n)     the wait before reconnect attempt n (0-based): 1 s, 2 s, 4 s ... capped at 60 s, then ±20% jitter,
 *                    and the result never exceeds the 60 s cap.
 *   evaluateBreaker  modelled on openclawCircuitBreaker.evaluateCircuit: CLOSED until 5 consecutive failed connects, then
 *                    OPEN for 10 minutes, then HALF_OPEN (one try). A failed half-open try re-opens it (the caller stamps
 *                    openedAt again); a successful connect clears both counters.
 */
export const INTENTS = 1 + 128;
export const GATEWAY_URL = 'wss://gateway.discord.gg/?v=10&encoding=json';
export const BACKOFF_BASE_MS = 1_000;
export const BACKOFF_MAX_MS = 60_000;
export const JITTER = 0.2;
export const BREAKER_FAILS = 5;
export const BREAKER_COOLDOWN_MS = 10 * 60_000;

/** rand() in [0, 1): 0.5 means no jitter. */
export function backoffMs(attempt: number, rand: () => number = Math.random): number {
  const n = Math.max(0, Math.floor(attempt));
  const base = Math.min(BACKOFF_MAX_MS, BACKOFF_BASE_MS * 2 ** Math.min(n, 30));
  const jittered = base * (1 + JITTER * (2 * rand() - 1));
  return Math.max(0, Math.min(BACKOFF_MAX_MS, Math.round(jittered)));
}

export type BreakerState = 'CLOSED' | 'OPEN' | 'HALF_OPEN';

export function evaluateBreaker(consecutiveFailures: number, openedAt: number | null, now: number): BreakerState {
  if (openedAt !== null) return now - openedAt < BREAKER_COOLDOWN_MS ? 'OPEN' : 'HALF_OPEN';
  return consecutiveFailures >= BREAKER_FAILS ? 'OPEN' : 'CLOSED';
}

/** Close codes after which a RESUME is not allowed (Discord gateway docs): start a fresh IDENTIFY instead. */
export const NON_RESUMABLE = new Set([4004, 4007, 4009, 4010, 4011, 4012, 4013, 4014]);

export type FatalState = 'failed_auth' | 'failed_config';
/**
 * WC3.1b: close codes after which Discord says NOT to reconnect. The gateway stops and opens no further socket until the
 * owner saves or clears the bot (restartOfficeGateway). 4004 is a refused token; 4010-4012 (shard / API version) are grouped
 * with it as failed_auth, per the coordinator's spec; 4013/4014 (invalid or disallowed intents) are failed_config.
 * 4007 and 4009 are NOT here: they reconnect with a fresh IDENTIFY.
 */
export const FATAL_CLOSE: ReadonlyMap<number, FatalState> = new Map<number, FatalState>([
  [4004, 'failed_auth'], [4010, 'failed_auth'], [4011, 'failed_auth'], [4012, 'failed_auth'], [4013, 'failed_config'], [4014, 'failed_config'],
]);
