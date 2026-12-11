/**
 * CI only: stop a log line written AFTER a test file finishes from failing the whole run.
 *
 * Why. When a test file is done, Jest swaps that file's console for one that prints
 * "Cannot log after tests are done" and sets process.exitCode = 1 (jest-runner
 * runTest.js freezeConsole). Several services start timers that log once more after
 * their tests end: aiEventService, openHouseCountdown, federationConsentEngine,
 * refreshTriggers, ghlSyncOrchestrator. A late line lands in the parent process at
 * random, so "Backend unit tests" went red with 0 failing tests on about half of all
 * runs, main included (4 of 8 main runs on 2026-12-09; PR #4802 and #4822 twice each,
 * every time with 64,565 passed and 0 failed).
 *
 * What this does. After each file's own tests and hooks have run, the global console
 * is replaced with one that still prints every late line to stderr, tagged
 * "[late-log]", but does not touch the exit code. Test assertions, failures, timeouts
 * and crashes still fail the run exactly as before; only the late-log side effect is
 * made non-fatal. Local runs (jest.config.ts) keep Jest's default strict behavior,
 * so a developer still sees the warning in full.
 *
 * Not handled here: the timers themselves. They should be unref'd or cleared in those
 * services' tests; the [late-log] tag makes them easy to find with grep.
 */
afterAll(() => {
  const write = (level: string) => (...args: unknown[]): void => {
    const text = args.map((a) => (typeof a === 'string' ? a : safeString(a))).join(' ');
    process.stderr.write(`[late-log] ${level}: ${text.slice(0, 500)}\n`);
  };
  const quiet = {
    ...console,
    log: write('log'),
    info: write('info'),
    warn: write('warn'),
    error: write('error'),
    debug: write('debug'),
  };
  // Swap the global, not Jest's frozen BufferedConsole: code that logs late reads
  // `console` at call time, so it reaches this object instead of fakeConsolePush.
  globalThis.console = quiet as Console;
});

function safeString(value: unknown): string {
  try {
    return value instanceof Error ? `${value.name}: ${value.message}` : JSON.stringify(value);
  } catch {
    // Circular or otherwise unserializable: the type is enough to locate the source.
    return `<${typeof value}>`;
  }
}
