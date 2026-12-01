/**
 * Which Cloudflare live input a new occurrence should be bound to.
 *
 * L7.1 made a broadcast creatable by ticking a box, and the occurrence it created had no
 * `provider_session_id` — so nothing told playback which input to sign, and the occurrence was
 * real, correctly private, correctly roomed, correctly timed, and unplayable. During Test 2 the
 * field had to be set by hand before anyone could watch.
 *
 * THE STRATEGY IS A DECISION, SO IT IS NAMED AND SWAPPABLE rather than hardcoded.
 *
 *   shared          one durable input reused by every class. One stream key configured in Zoom
 *                   once. Two classes can never air simultaneously.
 *   per_occurrence  an input per class: clean isolation and per-class keys, at the cost of
 *                   reconfiguring Zoom's destination every time — the manual work L7.1 removed.
 *   per_series      a weekly show keeps its key; different shows stay isolated.
 *
 * `shared` IS THE DEFAULT AND `per_occurrence` IS NOW BUILT (10540856427). `per_series` is still
 * named and refused.
 *
 * `shared` was chosen originally because Ali was asked three times for the strategy and the
 * answer did not come, so it proceeded on the recommendation rather than blocking: simplest,
 * most deterministic, smallest blast radius, and what both airings already used.
 *
 * WHAT CHANGED IS THE COST OF THE ALTERNATIVE. The objection to `per_occurrence` was that it
 * meant "reconfiguring Zoom's destination every time - the manual work L7.1 removed". That is no
 * longer true: `broadcastLivestreamControl` (10547711336) reads the occurrence's OWN input and
 * writes it into Zoom on `mark_content_started`, so a per-occurrence key costs nobody a
 * keystroke. The ticket that looked expensive became cheap because the one before it shipped.
 *
 * TWO FUNCTIONS, AND THE SPLIT IS LOAD-BEARING. `resolveLiveInput` stays PURE and shared-only;
 * minting needs the network, and a pure decision function is what lets every branch be argued
 * with in a test. `provisionLiveInput` is the async one that may create something.
 *
 * THAT SPLIT ALSO SCOPES THE CHANGE. The Comms Hub live panel
 * (`services/commsHub/live/livePanel.ts`) still calls `resolveLiveInput`, and it is built on the
 * assumption of ONE input: `inputHolder` finds a competing event by matching the same uid, and
 * `withInputLock` takes an advisory lock keyed on it, which together produce the "only one event
 * can use the stream at a time" guard an organizer sees. Per-occurrence inputs would quietly
 * disarm that guard, so the Comms Hub keeps the shared resolver and will REFUSE loudly if the
 * strategy is switched, rather than half-working. Whether the Comms Hub should move too - which
 * means rebuilding its contention guard around the Zoom MEETING instead of the Cloudflare input -
 * is a cross-module decision, and it is Ali's, not this module's.
 *
 * REFUSING IS A FEATURE. If no input resolves, creation must fail rather than produce an
 * occurrence that looks fine and cannot play. That is worse than no occurrence, because it is
 * discovered by an audience rather than by an admin.
 */

import { createLiveInput } from './providers/cloudflareStreamProvider';

/** Cloudflare's own uid shape. Anything else is a URL-shaped injection, not a typo. */
const UID_PATTERN = /^[0-9a-f]{32}$/;

export const BINDING_STRATEGIES = ['shared', 'per_occurrence', 'per_series'] as const;
export type BindingStrategy = (typeof BINDING_STRATEGIES)[number];

export const DEFAULT_STRATEGY: BindingStrategy = 'shared';

export type BindingRefusal =
  | 'unknown_strategy'
  | 'strategy_not_implemented'
  | 'no_input_configured'
  | 'malformed_input_uid'
  /** The strategy was `per_occurrence` and Cloudflare would not create the input. */
  | 'mint_failed';

export type BindingResult =
  | { bound: true; provider: 'cloudflare'; providerSessionId: string; strategy: BindingStrategy }
  | { bound: false; reason: BindingRefusal; detail?: string };

/**
 * Resolve the live input for a new occurrence.
 *
 * Pure: reads an environment map and returns a decision. No network, no database — the caller
 * decides what to do with a refusal, and a test can exercise every branch without either.
 */
export function resolveLiveInput(env: NodeJS.ProcessEnv = process.env): BindingResult {
  const raw = (env.BROADCAST_INPUT_STRATEGY || DEFAULT_STRATEGY).trim() as BindingStrategy;

  if (!(BINDING_STRATEGIES as readonly string[]).includes(raw)) {
    return { bound: false, reason: 'unknown_strategy', detail: raw };
  }
  if (raw !== 'shared') {
    /**
     * THIS FUNCTION ANSWERS ONLY FOR THE SHARED INPUT, BY DESIGN.
     *
     * `per_occurrence` IS built - see `provisionLiveInput` below - but it cannot be answered
     * here, because minting needs the network and this is pure. Callers that cannot mint get a
     * refusal rather than a wrong uid, and the Comms Hub live panel is one of them on purpose:
     * its one-event-at-a-time guard is built by matching a single shared uid, so a
     * per-occurrence world would silently disarm it. Refusing loudly is the safe answer until
     * that guard is rebuilt around the Zoom meeting.
     */
    return { bound: false, reason: 'strategy_not_implemented', detail: raw };
  }

  const uid = (env.CLOUDFLARE_STREAM_LIVE_INPUT_UID || '').trim();
  if (!uid) return { bound: false, reason: 'no_input_configured' };
  if (!UID_PATTERN.test(uid)) {
    // Deliberately does NOT echo the value: it is read from the environment and an error
    // string becomes a log line.
    return { bound: false, reason: 'malformed_input_uid' };
  }

  return { bound: true, provider: 'cloudflare', providerSessionId: uid, strategy: 'shared' };
}

/* ─────────────────────────────────────────────────────── provisioning (may mint) ─ */

/**
 * What the pure planner decided, for a caller that CAN create an input.
 *
 * `mint` is a third state rather than a refusal, because "we have no uid yet and that is fine"
 * is a different fact from "we cannot proceed". Collapsing them is how `per_occurrence` ended up
 * reported as `strategy_not_implemented` for as long as it did.
 */
export type BindingPlan =
  | { kind: 'use'; provider: 'cloudflare'; providerSessionId: string; strategy: 'shared' }
  | { kind: 'mint'; provider: 'cloudflare'; strategy: 'per_occurrence' }
  | { kind: 'refuse'; reason: BindingRefusal; detail?: string };

/** Pure. The whole strategy decision, with no network and no database. */
export function planLiveInput(env: NodeJS.ProcessEnv = process.env): BindingPlan {
  const raw = (env.BROADCAST_INPUT_STRATEGY || DEFAULT_STRATEGY).trim() as BindingStrategy;

  if (!(BINDING_STRATEGIES as readonly string[]).includes(raw)) {
    return { kind: 'refuse', reason: 'unknown_strategy', detail: raw };
  }
  if (raw === 'per_series') {
    // Still named and still not built. Saying so beats falling back to shared, which would
    // ignore an operator's explicit choice and bind every class to one input.
    return { kind: 'refuse', reason: 'strategy_not_implemented', detail: raw };
  }
  if (raw === 'per_occurrence') {
    return { kind: 'mint', provider: 'cloudflare', strategy: 'per_occurrence' };
  }

  const shared = resolveLiveInput(env);
  return shared.bound
    ? { kind: 'use', provider: 'cloudflare', providerSessionId: shared.providerSessionId, strategy: 'shared' }
    : { kind: 'refuse', reason: shared.reason, detail: shared.detail };
}

export interface ProvisionRequest {
  /**
   * The occurrence key, used as Cloudflare's idempotency key and in the input's display name.
   * It is derived before any write (`occurrenceKeyFor`), which is what makes it usable as the
   * key: the same session at the same instant always produces the same string.
   */
  occurrenceKey: string;
  /** For the Cloudflare dashboard, so a human can tell these apart. */
  title: string;
  correlationId?: string;
  env?: NodeJS.ProcessEnv;
  /** Test seam. Production passes nothing and gets the real provider. */
  createImpl?: typeof createLiveInput;
}

/**
 * The live input for a new occurrence, creating one if the strategy says so.
 *
 * IDEMPOTENCY HAS TWO LAYERS, DELIBERATELY, because the first one is not ours to guarantee.
 *
 *   1. `Idempotency-Key: <occurrence key>` on the create call. `createLiveInput` has sent this
 *      header since it was written. Whether Cloudflare honours it on live inputs is not
 *      something this repo has ever verified against the live API, so it is treated as a
 *      best-effort first line and not as the guarantee.
 *   2. The caller mints ONLY when it is about to create a row, after finding no existing
 *      occurrence - and if its insert then loses the unique race, it deletes the input it just
 *      made (`deleteLiveInput`). That layer depends on nothing but our own code, which is why
 *      it is the one the design actually rests on.
 *
 * An orphaned live input is not cosmetic: it is billable, and its recordings cannot be
 * attributed to any class, which is one of the things per-occurrence inputs exist to fix.
 */
export async function provisionLiveInput(req: ProvisionRequest): Promise<BindingResult> {
  const plan = planLiveInput(req.env);

  if (plan.kind === 'refuse') return { bound: false, reason: plan.reason, detail: plan.detail };
  if (plan.kind === 'use') {
    return {
      bound: true, provider: 'cloudflare', providerSessionId: plan.providerSessionId, strategy: 'shared',
    };
  }

  const create = req.createImpl ?? createLiveInput;
  try {
    const input = await create(
      { name: inputDisplayName(req.title, req.occurrenceKey), idempotencyKey: req.occurrenceKey },
      { correlationId: req.correlationId },
    );
    return {
      bound: true, provider: 'cloudflare', providerSessionId: input.uid, strategy: 'per_occurrence',
    };
  } catch (err) {
    /**
     * `detail` carries the upstream CLASS, never the upstream message: the provider's own
     * comment says its message can carry account detail and reaches a producer's screen, and
     * this refusal becomes a log line.
     */
    const detail = (err as { error_class?: string })?.error_class ?? (err as Error)?.name ?? 'UpstreamUnavailable';
    return { bound: false, reason: 'mint_failed', detail };
  }
}

/**
 * What a human sees in the Cloudflare dashboard.
 *
 * Capped, because Cloudflare's meta name is not a place to discover a length limit at airtime,
 * and the key is kept whole rather than the title: the title is nice for a person, the key is
 * the only part that identifies which airing this input belongs to.
 */
export function inputDisplayName(title: string, occurrenceKey: string): string {
  // Trim BEFORE defaulting: a whitespace-only title is truthy, so `title || 'Untitled'` would
  // keep the spaces and then trim them away to nothing, making the fallback dead code.
  const room = Math.max(0, 120 - occurrenceKey.length - 3);
  const short = ((title ?? '').trim() || 'Untitled').slice(0, room);
  return short ? `${short} - ${occurrenceKey}` : occurrenceKey;
}
