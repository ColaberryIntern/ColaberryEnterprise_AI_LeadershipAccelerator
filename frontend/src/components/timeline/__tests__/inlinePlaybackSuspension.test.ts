/**
 * inlinePlaybackSuspension — the signal that stops media tiles playing behind an
 * open drawer.
 *
 * The counter semantics are the whole point of this file. A boolean would be
 * shorter and wrong: overlays overlap, and React StrictMode mounts effects twice
 * in development, so the first release would unsuspend while another overlay was
 * still open — which is the original bug back again, only harder to reproduce.
 */
import {
  suspendInlinePlayback,
  isInlinePlaybackSuspended,
  subscribeInlinePlayback,
  __resetInlinePlaybackSuspensionForTests,
} from '../inlinePlaybackSuspension';

beforeEach(() => __resetInlinePlaybackSuspensionForTests());

describe('suspension lifecycle', () => {
  it('is not suspended until something suspends it', () => {
    expect(isInlinePlaybackSuspended()).toBe(false);
  });

  it('suspends while an overlay is open and resumes when it closes', () => {
    const release = suspendInlinePlayback();
    expect(isInlinePlaybackSuspended()).toBe(true);
    release();
    expect(isInlinePlaybackSuspended()).toBe(false);
  });

  it('stays suspended until the LAST overlapping overlay closes', () => {
    const first = suspendInlinePlayback();
    const second = suspendInlinePlayback();

    first();
    expect(isInlinePlaybackSuspended()).toBe(true); // second is still open

    second();
    expect(isInlinePlaybackSuspended()).toBe(false);
  });

  it('treats a repeated release as a no-op, so a double cleanup cannot go negative', () => {
    const release = suspendInlinePlayback();
    release();
    release();
    release();
    expect(isInlinePlaybackSuspended()).toBe(false);

    // The real failure a negative count would cause: the next overlay opens and
    // nothing is suspended, because the count has to climb back past zero first.
    const next = suspendInlinePlayback();
    expect(isInlinePlaybackSuspended()).toBe(true);
    next();
  });

  it('survives a StrictMode-style double mount and single unmount', () => {
    // React 18 StrictMode runs mount -> cleanup -> mount in development.
    const a = suspendInlinePlayback();
    a();
    const b = suspendInlinePlayback();
    expect(isInlinePlaybackSuspended()).toBe(true);
    b();
    expect(isInlinePlaybackSuspended()).toBe(false);
  });
});

describe('subscribers', () => {
  it('notifies on the transition into and out of suspension', () => {
    const seen: boolean[] = [];
    const unsubscribe = subscribeInlinePlayback(() => seen.push(isInlinePlaybackSuspended()));

    const release = suspendInlinePlayback();
    release();

    expect(seen).toEqual([true, false]);
    unsubscribe();
  });

  it('does not notify for a nested overlay that changes nothing observable', () => {
    const first = suspendInlinePlayback();
    const seen: boolean[] = [];
    const unsubscribe = subscribeInlinePlayback(() => seen.push(isInlinePlaybackSuspended()));

    const second = suspendInlinePlayback(); // already suspended; no state change
    expect(seen).toEqual([]);

    second();
    expect(seen).toEqual([]); // first still holds it

    first();
    expect(seen).toEqual([false]);
    unsubscribe();
  });

  it('stops notifying after unsubscribe', () => {
    let calls = 0;
    const unsubscribe = subscribeInlinePlayback(() => { calls += 1; });
    unsubscribe();
    suspendInlinePlayback()();
    expect(calls).toBe(0);
  });
});
