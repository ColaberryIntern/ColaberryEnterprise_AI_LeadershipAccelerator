import {
  claimWatch,
  releaseWatch,
  ownsWatch,
  watchOwnerOf,
  guardWatchBeat,
  resetWatchOwnership,
} from '../watchOwnership';
import { creditForTick, TICK_GRACE_S, MAX_PLAYBACK_RATE } from '../watchCredit';
import { creditableTick } from '../watchSuppression';
import type { WatchBeatPayload } from '../VideoEmbed';

/**
 * PF2.3 — the BREAK pass over the PF2.x watch group.
 *
 * The ticket names six ways to try to break this group: an empty state, a second player, a 429
 * answer, a dropped socket, the same operation twice in one second, and a skewed clock. This file
 * is the record of running each one against the real modules, and the reproduction of every break
 * it actually found. A scenario that did NOT break is still written down here with the assertion
 * that proves it, because "we looked and it held" is only worth something if the looking is a
 * test somebody can re-run — three of the six were already safe, and nothing in the suite said so.
 *
 * The one real break: a saver that throws SYNCHRONOUSLY left its fingerprint behind, so the
 * identical retry was eaten as a redelivery and those seconds were destroyed. `watchOwnership`'s
 * own header promises "a failed save leaves NO fingerprint"; that promise was true only for a
 * rejected promise, which is the shape all three live savers happen to return today. A contract
 * that holds only for the callers who happen to exist is the same latent regression the ownership
 * rule itself exists to stop, so it is fixed rather than filed.
 *
 * Findings recorded as examined-and-safe, so a later session does not re-chase them:
 *   - A BACKWARD clock skew cannot pay out. `creditForTick` clamps a non-positive elapsed to 0,
 *     which caps the tick at TICK_GRACE_S rather than crediting a negative or unbounded span.
 *   - A non-finite playhead cannot poison `position`. Both message channels reject a non-number
 *     before calling `tick`, and JSON carries neither NaN nor Infinity, so the un-guarded
 *     `Math.max(position, pos)` on line 243 of VideoEmbed is not reachable from either provider.
 *   - The retry BACK-OFF is per-mount, not per-key, so a second player opening after a 429 sends
 *     once without waiting. That is one request on a deliberate user action, not the re-credit
 *     storm watchRetry exists to prevent, and the new mount starts its own back-off on its own
 *     first failure. Left as is, on purpose.
 */

const KEY = 'card-break';
const payload = (over: Partial<WatchBeatPayload> = {}): WatchBeatPayload => ({
  delta_s: 15,
  position_s: 100,
  duration_s: 600,
  provider: 'youtube',
  ...over,
});

beforeEach(() => resetWatchOwnership());

// ── BREAK 1: empty state ──────────────────────────────────────────────────────

describe('BREAK: empty state', () => {
  it('an unclaimed key saves nothing rather than throwing', () => {
    const save = jest.fn();
    const guarded = guardWatchBeat(KEY, 'tile#1', save)!;
    expect(watchOwnerOf(KEY)).toBeNull();
    expect(() => guarded(payload())).not.toThrow();
    expect(save).not.toHaveBeenCalled();
  });

  it('releasing a key that was never claimed is a no-op, not a crash', () => {
    expect(() => releaseWatch(KEY, 'ghost#1')).not.toThrow();
    expect(watchOwnerOf(KEY)).toBeNull();
  });

  it('an empty key or owner cannot silently take ownership of anything', () => {
    claimWatch('', 'tile#1');
    claimWatch(KEY, '');
    expect(watchOwnerOf('')).toBeNull();
    expect(watchOwnerOf(KEY)).toBeNull();
    expect(ownsWatch(KEY, '')).toBe(false);
  });

  it('a beat with no position and no duration is still saved, and still dedups', () => {
    const save = jest.fn();
    const guarded = guardWatchBeat(KEY, 'tile#1', save)!;
    claimWatch(KEY, 'tile#1');
    const bare = { delta_s: 5 } as WatchBeatPayload;
    guarded(bare);
    guarded({ ...bare });
    expect(save).toHaveBeenCalledTimes(1);
    guarded({ delta_s: 6 } as WatchBeatPayload);
    expect(save).toHaveBeenCalledTimes(2);
  });
});

// ── BREAK 2: a second player (and a third) ────────────────────────────────────

describe('BREAK: more players than the rule was written for', () => {
  it('three deep, the newest owns and the older two are silent', () => {
    const saves = { tile: jest.fn(), drawer: jest.fn(), work: jest.fn() };
    const tile = guardWatchBeat(KEY, 'tile#1', saves.tile)!;
    const drawer = guardWatchBeat(KEY, 'drawer#2', saves.drawer)!;
    const work = guardWatchBeat(KEY, 'work#3', saves.work)!;
    claimWatch(KEY, 'tile#1');
    claimWatch(KEY, 'drawer#2');
    claimWatch(KEY, 'work#3');
    tile(payload({ position_s: 10 }));
    drawer(payload({ position_s: 20 }));
    work(payload({ position_s: 30 }));
    expect(saves.tile).not.toHaveBeenCalled();
    expect(saves.drawer).not.toHaveBeenCalled();
    expect(saves.work).toHaveBeenCalledTimes(1);
  });

  it('releasing the MIDDLE claimant out of order leaves the newest in charge', () => {
    claimWatch(KEY, 'tile#1');
    claimWatch(KEY, 'drawer#2');
    claimWatch(KEY, 'work#3');
    releaseWatch(KEY, 'drawer#2');
    expect(watchOwnerOf(KEY)).toBe('work#3');
    releaseWatch(KEY, 'work#3');
    expect(watchOwnerOf(KEY)).toBe('tile#1');
  });

  it('re-claiming a key already held moves it to the top instead of stacking twice', () => {
    claimWatch(KEY, 'tile#1');
    claimWatch(KEY, 'drawer#2');
    claimWatch(KEY, 'tile#1');
    expect(watchOwnerOf(KEY)).toBe('tile#1');
    releaseWatch(KEY, 'tile#1');
    expect(watchOwnerOf(KEY)).toBe('drawer#2');
  });
});

// ── BREAK 3 & 4: a 429 answer, and a dropped socket ───────────────────────────

describe('BREAK: the save fails', () => {
  const rateLimited = () => Object.assign(new Error('Too Many Requests'), {
    response: { status: 429, headers: { 'ratelimit-reset': '42' } },
  });

  it('a 429 is re-thrown to the caller, so the seconds can be re-credited', async () => {
    const save = jest.fn(() => Promise.reject(rateLimited()));
    const guarded = guardWatchBeat(KEY, 'tile#1', save)!;
    claimWatch(KEY, 'tile#1');
    await expect(guarded(payload()) as Promise<unknown>).rejects.toMatchObject({
      response: { status: 429 },
    });
  });

  it('after a 429 the byte-identical retry is allowed through', async () => {
    const save = jest.fn(() => Promise.reject(rateLimited()));
    const guarded = guardWatchBeat(KEY, 'tile#1', save)!;
    claimWatch(KEY, 'tile#1');
    await (guarded(payload()) as Promise<unknown>).catch(() => undefined);
    await (guarded(payload()) as Promise<unknown>).catch(() => undefined);
    expect(save).toHaveBeenCalledTimes(2);
  });

  it('a dropped socket (a bare TypeError, no response) rolls back the same way', async () => {
    const save = jest.fn(() => Promise.reject(new TypeError('Failed to fetch')));
    const guarded = guardWatchBeat(KEY, 'tile#1', save)!;
    claimWatch(KEY, 'tile#1');
    await (guarded(payload()) as Promise<unknown>).catch(() => undefined);
    await (guarded(payload()) as Promise<unknown>).catch(() => undefined);
    expect(save).toHaveBeenCalledTimes(2);
  });

  it('a save that never settles does not block the NEXT, distinct beat', () => {
    const save = jest.fn(() => new Promise(() => { /* hangs forever */ }));
    const guarded = guardWatchBeat(KEY, 'tile#1', save)!;
    claimWatch(KEY, 'tile#1');
    guarded(payload({ position_s: 100 }));
    guarded(payload({ position_s: 115 }));
    expect(save).toHaveBeenCalledTimes(2);
  });

  /**
   * THE BREAK. A synchronous throw never reached the rollback, because the rollback lived only in
   * the promise's rejection handler. The fingerprint survived a save that never happened, and the
   * retry — byte-identical by design, since VideoEmbed re-credits without moving `position` — was
   * dropped as a redelivery. Watch time destroyed by the dedup, which is the exact failure the
   * rollback was added to prevent for the promise path.
   */
  it('a saver that throws SYNCHRONOUSLY leaves no fingerprint, so its retry still goes out', () => {
    const save = jest.fn(() => { throw new Error('boom'); });
    const guarded = guardWatchBeat(KEY, 'tile#1', save)!;
    claimWatch(KEY, 'tile#1');
    expect(() => guarded(payload())).toThrow('boom');
    expect(() => guarded(payload())).toThrow('boom');
    expect(save).toHaveBeenCalledTimes(2);
  });

  it('a synchronous throw does not clobber a LATER beat\'s fingerprint', () => {
    const save = jest.fn((b: WatchBeatPayload) => {
      if (b.position_s === 100) throw new Error('boom');
      return undefined;
    });
    const guarded = guardWatchBeat(KEY, 'tile#1', save)!;
    claimWatch(KEY, 'tile#1');
    expect(() => guarded(payload({ position_s: 100 }))).toThrow('boom');
    guarded(payload({ position_s: 115 }));
    guarded(payload({ position_s: 115 }));
    expect(save).toHaveBeenCalledTimes(2);
  });
});

// ── BREAK 5: the same operation twice in one second ───────────────────────────

describe('BREAK: the same operation twice in one second', () => {
  it('two identical payloads in the same tick save once', () => {
    const save = jest.fn();
    const guarded = guardWatchBeat(KEY, 'tile#1', save)!;
    claimWatch(KEY, 'tile#1');
    guarded(payload());
    guarded(payload());
    expect(save).toHaveBeenCalledTimes(1);
  });

  it('only the IMMEDIATELY previous payload is remembered, so a rewatch still saves', () => {
    const save = jest.fn();
    const guarded = guardWatchBeat(KEY, 'tile#1', save)!;
    claimWatch(KEY, 'tile#1');
    guarded(payload({ position_s: 100 }));
    guarded(payload({ position_s: 115 }));
    guarded(payload({ position_s: 100 }));
    expect(save).toHaveBeenCalledTimes(3);
  });

  it('two players firing the same payload in one second still save once, from one of them', () => {
    const saves = { tile: jest.fn(), drawer: jest.fn() };
    const tile = guardWatchBeat(KEY, 'tile#1', saves.tile)!;
    const drawer = guardWatchBeat(KEY, 'drawer#2', saves.drawer)!;
    claimWatch(KEY, 'tile#1');
    claimWatch(KEY, 'drawer#2');
    tile(payload());
    drawer(payload());
    expect(saves.tile).not.toHaveBeenCalled();
    expect(saves.drawer).toHaveBeenCalledTimes(1);
  });
});

// ── BREAK 6: a skewed clock ───────────────────────────────────────────────────

describe('BREAK: a skewed clock', () => {
  it('a clock that jumped BACKWARD cannot credit a negative or unbounded span', () => {
    expect(creditForTick(30, -300)).toBe(TICK_GRACE_S);
    expect(creditForTick(30, -0.001)).toBe(TICK_GRACE_S);
    expect(creditForTick(30, -300)).toBeGreaterThan(0);
  });

  it('a clock that jumped FORWARD still credits no more than the playhead actually moved', () => {
    expect(creditForTick(4, 600)).toBe(4);
  });

  it('a forward jump cannot turn a scrub into credit beyond the advance itself', () => {
    expect(creditForTick(2400, 600)).toBe(Math.min(2400, 600 * MAX_PLAYBACK_RATE + TICK_GRACE_S));
    expect(creditForTick(2400, 0.05)).toBeLessThan(1);
  });

  it('a hidden page earns nothing however the clock behaves', () => {
    const spy = jest.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    try {
      expect(creditableTick(true, true)).toBe(false);
    } finally {
      spy.mockRestore();
    }
  });
});
