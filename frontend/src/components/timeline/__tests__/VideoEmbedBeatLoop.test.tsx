/**
 * The save loop that discarded watch progress (19 Nov 2026, reported by Swati Raman).
 *
 * VideoEmbed's iframe effect listed `onWatchBeat` in its dependency array, and its cleanup
 * FLUSHES a beat. TimelineCard passed an inline arrow, so the callback's identity changed on
 * every render of the card -- which tore the effect down, re-ran the provider handshake, and
 * emitted a beat, that often. Those beats then met an IP-keyed rate limiter whose key was the
 * Cloudflare edge rather than the learner, so the ones that lost the race were rejected; and
 * because the client clears its buffer BEFORE it sends, the seconds in a rejected beat were
 * destroyed rather than retried. Learners could not reach 75% on video cards.
 *
 * These tests pin all three halves of the fix: the effect no longer depends on the callback's
 * identity, it still reacts to tracking being switched on, and a rejected send puts the seconds
 * back instead of losing them.
 *
 * The native <video> path is covered by VideoEmbedExitBeat.test.tsx. This file deliberately uses
 * a YOUTUBE source, because the defect lives in the iframe branch and a file source never
 * executes it.
 */
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';
import VideoEmbed, { type WatchBeatPayload } from '../VideoEmbed';
import { parseVideoUrl } from '../../../utils/videoEmbed';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const source = parseVideoUrl('https://www.youtube.com/watch?v=dQw4w9WgXcQ');

let container: HTMLDivElement;
let root: Root;
let beats: WatchBeatPayload[];
let now: number;
let nowSpy: jest.SpyInstance;

/** The window of the component's OWN iframe. VideoEmbed now ignores a player that is not this
 *  one, so every message a test sends has to claim to come from here or it is correctly dropped. */
const ownWindow = (): Window => {
  const el = container.querySelector('iframe');
  if (!el?.contentWindow) throw new Error('iframe is not mounted, so there is no own window to post from');
  return el.contentWindow;
};

/** One YouTube infoDelivery message, one second of wall clock after the previous one. */
const tick = (positionS: number, from: Window | null = null) => {
  now += 1000;
  act(() => {
    window.dispatchEvent(new MessageEvent('message', {
      origin: 'https://www.youtube.com',
      source: from ?? ownWindow(),
      data: JSON.stringify({
        event: 'infoDelivery',
        info: { currentTime: positionS, duration: 600, playerState: 1 },
      }),
    }));
  });
};
/** Play from `from` to `to` seconds, one sample a second, so the clock never limits credit. */
const play = (from: number, to: number) => { for (let t = from; t <= to; t += 1) tick(t); };

const render = (onWatchBeat?: (b: WatchBeatPayload) => void | Promise<unknown>) => {
  act(() => {
    root.render(<VideoEmbed source={source} title="Lesson" autoplay onWatchBeat={onWatchBeat} />);
  });
};

beforeEach(() => {
  beats = [];
  now = 1_700_000_000_000;
  nowSpy = jest.spyOn(Date, 'now').mockImplementation(() => now);
  container = document.createElement('div');
  document.body.appendChild(container);
  act(() => { root = createRoot(container); });
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  nowSpy.mockRestore();
});

it('uses the iframe path, which is where the defect lives', () => {
  expect(source?.kind).toBe('iframe');
  expect(source?.provider).toBe('youtube');
});

it('a re-render with a brand new callback identity does not emit a beat', () => {
  // A fresh arrow every render is exactly what TimelineCard used to pass.
  render((b) => { beats.push(b); });
  play(0, 8);                       // 8s buffered, under the 15s flush threshold
  expect(beats).toHaveLength(0);

  for (let i = 0; i < 5; i += 1) render((b) => { beats.push(b); });

  // Before the fix each of these re-renders tore the effect down and flushed, so this was 5
  // beats carrying slivers of watch time -- 5 POSTs for 8 seconds of video.
  expect(beats).toHaveLength(0);
});

it('still flushes normally once enough play time accumulates', () => {
  render((b) => { beats.push(b); });
  play(0, 20);
  expect(beats).toHaveLength(1);
  expect(beats[0].provider).toBe('youtube');
  expect(beats[0].delta_s).toBeGreaterThanOrEqual(15);
});

it('still reacts when tracking is switched on, which is the only change the effect must notice', () => {
  render(undefined);                // admin preview: no tracking at all
  play(0, 20);
  expect(beats).toHaveLength(0);

  render((b) => { beats.push(b); }); // tracking appears -> the effect must start listening
  play(21, 41);
  expect(beats.length).toBeGreaterThanOrEqual(1);
});

it('re-credits the buffered seconds when the send is rejected, instead of destroying them', async () => {
  // The limiter used to reject beats that lost a race against every other learner on the same
  // Cloudflare PoP. A rejected beat must not cost the learner the time they actually watched.
  let failNext = true;
  render((b) => {
    beats.push(b);
    if (failNext) { failNext = false; return Promise.reject(new Error('429')); }
    return Promise.resolve();
  });

  play(0, 20);
  expect(beats).toHaveLength(1);
  const lost = beats[0].delta_s;
  expect(lost).toBeGreaterThanOrEqual(15);

  await act(async () => { await Promise.resolve(); });  // let the rejection handler run

  // Keep playing until the post-failure back-off has certainly elapsed (one tick a second, and
  // the first wait is at most BASE_RETRY_MS + jitter). This used to be three ticks, because a
  // rejected beat was retried on the VERY NEXT sample -- which is precisely the storm the
  // back-off now prevents, so the timing here changed with it. What is being asserted has not:
  // the seconds from the rejected beat are still carried, not destroyed.
  play(21, 35);
  expect(beats).toHaveLength(2);
  expect(beats[1].delta_s).toBeGreaterThanOrEqual(lost);
});

/**
 * The retry storm (P1 on the same to-do, measured in production 20 Nov 2026 by Swati Raman as
 * "a save every ~0.3 s, mostly 429").
 *
 * Re-crediting a rejected beat restores the buffer to at least FLUSH_AFTER_S -- which is the very
 * condition that triggers a flush -- and the next YouTube sample arrives about 0.3s later. So the
 * protection against LOSING watch time was also a loop that resent on every sample until the
 * limiter's window cleared. One transient failure became roughly three requests a second.
 *
 * This matters more than it looks: three of VideoEmbed's four callers currently swallow the
 * promise and so never re-credit at all. Giving them the protection without this back-off would
 * hand the storm to every watch surface, the drawer included.
 */
describe('a failed beat is not retried immediately', () => {
  /** A rejection shaped like the limiter's: a 429 carrying the seconds left in the window. */
  const rateLimited = () => Promise.reject({ response: { headers: { 'ratelimit-reset': '10' } } });

  /** Rejects the first send, resolves afterwards, recording every attempt in `beats`. */
  const failFirst = (reject: () => Promise<never>) => {
    let failed = false;
    return (b: WatchBeatPayload) => {
      beats.push(b);
      if (!failed) { failed = true; return reject(); }
      return Promise.resolve();
    };
  };

  it('holds the next send back instead of resending on the very next sample', async () => {
    render(failFirst(() => Promise.reject(new Error('Network Error'))));
    play(0, 20);
    expect(beats).toHaveLength(1);
    await act(async () => { await Promise.resolve(); });

    // Two more seconds of playback. The buffer is over the flush threshold the whole time,
    // because the rejected seconds were put back -- so before the back-off every one of these
    // samples sent another request.
    play(21, 22);
    expect(beats).toHaveLength(1);
  });

  it('resumes once the wait is over, so a failure delays reporting rather than ending it', async () => {
    render(failFirst(() => Promise.reject(new Error('Network Error'))));
    play(0, 20);
    await act(async () => { await Promise.resolve(); });

    play(21, 35);                       // comfortably past the first wait
    expect(beats.length).toBeGreaterThanOrEqual(2);
  });

  it('waits as long as the server asked, when the server said', async () => {
    render(failFirst(rateLimited));
    play(0, 20);
    expect(beats).toHaveLength(1);
    await act(async () => { await Promise.resolve(); });

    // RateLimit-Reset said 10 seconds. Five seconds in, the client must still be holding.
    play(21, 25);
    expect(beats).toHaveLength(1);

    // Past the window, it reports again.
    play(26, 45);
    expect(beats.length).toBeGreaterThanOrEqual(2);
  });

  it('lets an exit beat through the wait, because there is no later attempt to protect', async () => {
    render(failFirst(rateLimited));
    play(0, 20);
    await act(async () => { await Promise.resolve(); });

    play(21, 22);
    expect(beats).toHaveLength(1);      // still inside the 10s the server asked for

    // The tab is closing. Holding this beat back would destroy the watch time it carries, which
    // is the opposite of what the back-off is for.
    act(() => { window.dispatchEvent(new Event('pagehide')); });
    expect(beats).toHaveLength(2);
  });
});

/**
 * The second half of the same bug, found in production on 20 Nov 2026 by Swati Raman after the
 * loop fix shipped. The origin check passes for EVERY YouTube player on the page, so a card
 * showing two players had each tracker counting the other's playback too: watch time credited at
 * roughly 2x real play (158s watched, 324s credited), and up to 3.5x once the players drifted.
 * The direction of the fault had flipped -- progress was no longer destroyed, it was inflated,
 * and a learner could pass the 75% gate without watching 75%.
 */
describe('a tracker counts only its own player', () => {
  /** A DIFFERENT YouTube player on the same page, which must not feed this component. */
  const otherPlayer = (): Window => {
    const el = document.createElement('iframe');
    document.body.appendChild(el);
    if (!el.contentWindow) throw new Error('the second iframe has no contentWindow');
    return el.contentWindow;
  };

  it('ignores time updates posted by another player on the page', () => {
    render((b) => { beats.push(b); });
    const other = otherPlayer();

    // Well past the 15s flush threshold. Every one of these carries a correct YouTube origin and
    // a well-formed infoDelivery payload: the ONLY thing wrong with them is who sent them.
    for (let t = 0; t <= 40; t += 1) tick(t, other);

    expect(beats).toHaveLength(0);
  });

  it('still credits its own player, so the filter is not simply dropping everything', () => {
    render((b) => { beats.push(b); });
    const other = otherPlayer();

    // Interleaved, the way two players on one card actually behave.
    for (let t = 0; t <= 20; t += 1) { tick(t, other); tick(t); }

    // Exactly one player's worth of time, not two. Before the fix this credited both streams.
    expect(beats.length).toBeGreaterThanOrEqual(1);
    const credited = beats.reduce((n, b) => n + b.delta_s, 0);
    expect(credited).toBeLessThanOrEqual(21);
  });
});

/**
 * The LATER back-off steps (reported 2026-12-10 by Swati Raman as "save retry not tested for 429
 * and later back-off steps").
 *
 * The block above proves the FIRST failure waits. It does not prove the wait grows, and an
 * escalation nobody tests is how the storm of 20 Nov comes back: if the consecutive-failure count
 * never increments, every failure waits the same five seconds, and a server that is down for a
 * minute collects twelve requests per player instead of three. The mirror risk is the opposite
 * one -- a count that never RESETS turns one bad minute into a two-minute silence later in the
 * same lesson, with watch time piling up in a buffer that is capped.
 *
 * `retryDelayMs` is unit-tested for both, in watchRetry.test.ts. What was missing is the proof
 * that the live player actually feeds it a rising number and clears it on success. These tests
 * measure the wait the way a learner would experience it: in seconds of playback.
 *
 * Math.random is pinned at 0.5, which makes the exponential jitter exactly neutral, so the waits
 * are 5s, 10s, 20s rather than a band. The jitter itself is tested in watchRetry.test.ts.
 */
describe('the wait grows while failures are consecutive, and resets when they stop', () => {
  let randSpy: jest.SpyInstance;
  let pos: number;

  beforeEach(() => {
    randSpy = jest.spyOn(Math, 'random').mockReturnValue(0.5);
    pos = 0;
  });
  afterEach(() => randSpy.mockRestore());

  /** A send whose outcome is scripted per attempt, defaulting to success once the script runs out. */
  const scripted = (outcomes: Array<'fail' | 'ok'>) => {
    let n = 0;
    return (b: WatchBeatPayload) => {
      beats.push(b);
      const outcome = outcomes[n] ?? 'ok';
      n += 1;
      return outcome === 'fail'
        ? Promise.reject(new Error('Network Error'))
        : Promise.resolve();
    };
  };

  /** Play forward one second at a time until another beat goes out, and answer how many seconds
   *  that took. One sample is one second of wall clock, so the answer IS the wait the client
   *  imposed -- or, after a successful beat, the time the buffer took to refill. */
  const secondsUntilNextBeat = async (limit = 40): Promise<number> => {
    const before = beats.length;
    for (let i = 1; i <= limit; i += 1) {
      pos += 1;
      tick(pos);
      await act(async () => { await Promise.resolve(); });
      if (beats.length > before) return i;
    }
    return Number.POSITIVE_INFINITY;
  };

  /** Play to the first beat, which the script rejects. */
  const playToFirstFailure = async (outcomes: Array<'fail' | 'ok'>) => {
    render(scripted(outcomes));
    for (let t = 0; t <= 15; t += 1) { pos = t; tick(t); }
    await act(async () => { await Promise.resolve(); });
    expect(beats).toHaveLength(1);
  };

  it('doubles the wait on a second consecutive failure, instead of retrying every five seconds forever', async () => {
    await playToFirstFailure(['fail', 'fail']);

    // The rejected seconds were put back, so the buffer is over the flush threshold throughout
    // both waits. Every second below is a sample that WOULD have sent before the back-off.
    expect(await secondsUntilNextBeat()).toBe(5);    // first failure: the base wait
    expect(await secondsUntilNextBeat()).toBe(10);   // second failure: doubled, which is the claim
  });

  it('starts over at the base wait after a beat succeeds, so one bad minute does not slow the rest of the lesson', async () => {
    await playToFirstFailure(['fail', 'ok', 'fail']);

    expect(await secondsUntilNextBeat()).toBe(5);    // the failure's wait
    // That beat succeeded, so the buffer was cleared rather than re-credited and the next flush
    // waits on fifteen seconds of new playback, not on a back-off. Asserted so the 15 below is
    // not mistaken for a wait.
    expect(await secondsUntilNextBeat()).toBe(15);
    // This beat failed too, but not consecutively. If the count had not been cleared on success
    // this would be 10.
    expect(await secondsUntilNextBeat()).toBe(5);
  });
});
