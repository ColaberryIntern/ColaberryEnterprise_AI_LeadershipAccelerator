/**
 * Test double for services/automatedSendStop.ts (stop-guard R4 sender tests).
 *
 * Use it in a sender's test file:
 *
 *   jest.mock('<rel>/automatedSendStop', () =>
 *     require('<rel>/__tests__/helpers/automatedSendStopDouble').automatedSendStopModule());
 *   import { stopDouble, ON, UNREADABLE } from '<rel>/__tests__/helpers/automatedSendStopDouble';
 *   beforeEach(() => stopDouble.reset());          // every read answers "clear"
 *   stopDouble.always(ON);                         // every read answers "on"
 *   stopDouble.sequence(CLEAR, ON);                // 1st read clear (stop A), 2nd on (stop B)
 *
 * The reader itself (strict read, unreadable -> stopped, never throws) is tested
 * once in automatedSendStop.test.ts; sender tests only need its two answers.
 * The error class and guard mirror the real ones (same `error_class` tag), so a
 * sender's `isAutomatedSendBlocked` catch behaves exactly as in production.
 */
import type { AutomatedSendStopVerdict } from '../../automatedSendStop';

export const CLEAR: AutomatedSendStopVerdict = { stopped: false, cause: 'clear' };
export const ON: AutomatedSendStopVerdict = { stopped: true, cause: 'flag_on' };
export const UNREADABLE: AutomatedSendStopVerdict = { stopped: true, cause: 'unreadable' };

class State {
  queue: AutomatedSendStopVerdict[] = [];
  fallback: AutomatedSendStopVerdict = CLEAR;
  calls: string[] = [];
  reset(): void { this.queue = []; this.fallback = CLEAR; this.calls = []; }
  always(v: AutomatedSendStopVerdict): void { this.queue = []; this.fallback = v; }
  /** Answers in order; after the list runs out, the last one repeats. */
  sequence(...vs: AutomatedSendStopVerdict[]): void { this.queue = vs.slice(0, -1); this.fallback = vs[vs.length - 1] ?? CLEAR; }
  read(source: string): AutomatedSendStopVerdict { this.calls.push(source); return this.queue.shift() ?? this.fallback; }
}

export const stopDouble = new State();

export class AutomatedSendBlockedErrorDouble extends Error {
  readonly error_class = 'AutomatedSendBlocked' as const;
  constructor(readonly source: string, readonly cause_code: 'flag_on' | 'unreadable') {
    super(`Automated send stopped (${cause_code}) for ${source}`);
    this.name = 'AutomatedSendBlockedError';
  }
}

export function automatedSendStopModule(): Record<string, unknown> {
  const isBlocked = (err: unknown): boolean => typeof err === 'object' && err !== null
    && (err as { error_class?: unknown }).error_class === 'AutomatedSendBlocked';
  return {
    readAutomatedSendStop: async (source = 'unspecified') => stopDouble.read(source),
    AutomatedSendBlockedError: AutomatedSendBlockedErrorDouble,
    isAutomatedSendBlocked: isBlocked,
    assertAutomatedSendAllowed: async (source: string) => {
      const v = stopDouble.read(source);
      if (v.stopped) throw new AutomatedSendBlockedErrorDouble(source, v.cause);
    },
  };
}
