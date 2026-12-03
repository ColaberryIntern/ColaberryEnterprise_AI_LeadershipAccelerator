/* ------------------------------------------------------------------ */
/*  PaySimple block guard                                               */
/*                                                                     */
/*  Why: on 2026-12-03 PaySimple's Cloudflare started answering every   */
/*  call from our server with 403 "Sorry, you have been blocked". Our   */
/*  background jobs (the 20-minute AppPaymentReconcile sweep and the    */
/*  charge-ledger sync) kept calling on schedule, so a blocked server   */
/*  kept knocking, which can only prolong a block.                     */
/*                                                                     */
/*  What: apiRequest reports each response here. A Cloudflare block     */
/*  403 opens a cooldown; while it is open, BACKGROUND jobs skip their  */
/*  PaySimple work instead of calling. Interactive calls (checkout      */
/*  payment links) are never blocked by this guard: one member's call   */
/*  is cheap, and its success is what closes the cooldown early.        */
/*                                                                     */
/*  Failure modes: state is in-process memory, so a restart forgets an  */
/*  open cooldown and the next background run makes ONE call, which     */
/*  re-opens it if the block is still on. Not handled: a block that     */
/*  answers with something other than a Cloudflare 403 page; that stays */
/*  an ordinary error and the jobs keep their normal schedule.          */
/* ------------------------------------------------------------------ */

/** How long background jobs stay off PaySimple after the last block response. */
export const BLOCK_COOLDOWN_MS = 2 * 60 * 60 * 1000;

let lastBlockAt: number | null = null;

/** True for Cloudflare's "you have been blocked" page, not for an ordinary 403 (bad credentials). */
export function isCloudflareBlock(status: number, body: string): boolean {
  return status === 403 && /you have been blocked|cloudflare/i.test(body || '');
}

/** Called by apiRequest for every response it gets. */
export function recordPaysimpleResponse(status: number, body: string, nowMs: number = Date.now()): void {
  if (isCloudflareBlock(status, body)) {
    lastBlockAt = nowMs;
  } else if (status >= 200 && status < 300) {
    lastBlockAt = null;
  }
}

/** When background jobs may call PaySimple again, or null when they may call now. */
export function backgroundBlockedUntil(nowMs: number = Date.now()): Date | null {
  if (lastBlockAt === null) return null;
  const until = lastBlockAt + BLOCK_COOLDOWN_MS;
  return until > nowMs ? new Date(until) : null;
}

/**
 * For a background job: true (and one structured warn line) when it must skip
 * PaySimple because a block cooldown is open. The caller returns without calling.
 */
export function skipForPaysimpleBlock(service: string, nowMs: number = Date.now()): boolean {
  const until = backgroundBlockedUntil(nowMs);
  if (!until) return false;
  console.warn(JSON.stringify({
    level: 'warn', service, event: 'skipped_paysimple_blocked', error_class: 'UpstreamUnavailable',
    outcome: 'partial', context: { blockedUntil: until.toISOString() },
  }));
  return true;
}

/** Default reconcile window. A checkout is paid within minutes to days, and the sweep
 *  runs every 20 minutes, so anything older has already been looked at. */
export const DEFAULT_RECONCILE_LOOKBACK_DAYS = 30;

/**
 * Start of the AppPaymentReconcile window: the later of the program epoch and
 * `lookbackDays` ago. Before 2026-12-03 the sweep read every payment since the
 * epoch (2026-06-01) on every 20-minute run, a list that only grows.
 */
export function reconcileSince(epoch: string, lookbackDays: number | undefined, nowMs: number = Date.now()): Date {
  const days = Number.isFinite(lookbackDays) && (lookbackDays as number) > 0 ? (lookbackDays as number) : DEFAULT_RECONCILE_LOOKBACK_DAYS;
  const windowStart = nowMs - days * 86_400_000;
  const epochMs = Date.parse(epoch);
  return new Date(Number.isFinite(epochMs) ? Math.max(epochMs, windowStart) : windowStart);
}

/** Test hook. */
export function resetPaysimpleBlockGuard(): void {
  lastBlockAt = null;
}
