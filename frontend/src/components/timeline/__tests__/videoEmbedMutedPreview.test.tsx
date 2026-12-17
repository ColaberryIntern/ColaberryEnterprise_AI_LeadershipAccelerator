/**
 * PF2.2 — two kinds of playback that must never earn watch credit.
 *
 *  1. A MUTED SCROLL-BY PREVIEW. A media tile starts playing because the card came into the
 *     viewport, not because the learner asked for it. Crediting that toward the 75% watch gate
 *     is the same credibility failure as crediting two players at once: the gate stops measuring
 *     watching and starts measuring scrolling. The learner leaves the preview state by unmuting,
 *     and from that moment on their watching counts — but only from that moment.
 *
 *  2. A HIDDEN TAB. M0, answered by Ali on 15 Dec 2026: a video playing in a hidden tab with the
 *     sound on does NOT count, and every provider agrees. Until this, the dwell path (Loom,
 *     Wistia) had checked `document.hidden` since it was written while the player-channel path
 *     (YouTube, Vimeo) credited a backgrounded tab from the player's own clock — so the same
 *     hidden tab passed a gate on one video and earned nothing on another.
 *
 * Every assertion counts beats AT THE SAVE BOUNDARY — what the callback actually received —
 * rather than inspecting the component's state, so a change that keeps the internals tidy and
 * sends a beat anyway still fails.
 */
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';
import VideoEmbed, { type WatchBeatPayload, type WatchBeatMeta } from '../VideoEmbed';
import { parseVideoUrl } from '../../../utils/videoEmbed';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;
let calls: Array<[WatchBeatPayload, WatchBeatMeta | undefined]>;
let visibility: DocumentVisibilityState;
// The credit rule caps a playhead advance by the WALL CLOCK that really passed, so a test whose
// clock never moves cannot see a backfill bug at all: every jump is capped to the grace window and
// looks correctly refused. Real time has to be made to pass for the hidden window to mean anything.
let nowMs: number;
const realNow = Date.now;
// One trap in freezing the clock: it also freezes the retry back-off (`retryAtRef`). A future test
// here whose `onBeat` returns a REJECTING promise would wait forever, because the wait never
// expires. Advance the clock in such a test, or do not freeze it.
/** Let `s` seconds of real time pass, as they do while a learner is away. */
const elapse = (s: number) => { nowMs += s * 1000; };

const fileSource = parseVideoUrl('/media/welcome/ali-avatar-welcome-v1.mp4');
const ytSource = parseVideoUrl('https://www.youtube.com/watch?v=dQw4w9WgXcQ');
const audioSource = parseVideoUrl('/media/podcast/episode-7.mp3');

const onBeat = (beat: WatchBeatPayload, meta?: WatchBeatMeta) => { calls.push([beat, meta]); };
/** Total seconds the component asked the server to record, across every beat it sent. */
const credited = () => calls.reduce((sum, [b]) => sum + b.delta_s, 0);

const video = () => container.querySelector('video') as HTMLVideoElement;
const audio = () => container.querySelector('audio') as HTMLAudioElement;
const iframe = () => container.querySelector('iframe') as HTMLIFrameElement;

const mount = (node: React.ReactElement) => { act(() => { root.render(node); }); };

/** One native timeupdate at `t` seconds of a 109-second video, as a playing browser fires it. */
const fileTick = (t: number) => {
  const el = video();
  Object.defineProperty(el, 'currentTime', { configurable: true, value: t });
  Object.defineProperty(el, 'duration', { configurable: true, value: 109 });
  act(() => { el.dispatchEvent(new Event('timeupdate')); });
};
/** Half-second steps, which is what the credit rule pays at face value (TICK_GRACE_S). */
const filePlay = (from: number, to: number) => { for (let t = from; t <= to; t += 0.5) fileTick(t); };

/** One YouTube `infoDelivery` message, from THIS component's own iframe (it checks). */
const ytTick = (t: number) => {
  const ev = new MessageEvent('message', {
    data: JSON.stringify({ event: 'infoDelivery', info: { currentTime: t, duration: 600, playerState: 1 } }),
    origin: 'https://www.youtube.com',
  });
  Object.defineProperty(ev, 'source', { configurable: true, value: iframe().contentWindow });
  act(() => { window.dispatchEvent(ev); });
};
const ytPlay = (from: number, to: number) => { for (let t = from; t <= to; t += 0.5) ytTick(t); };

const unmute = () => {
  const el = video();
  Object.defineProperty(el, 'muted', { configurable: true, value: false });
  act(() => { el.dispatchEvent(new Event('volumechange')); });
};
const hide = () => { visibility = 'hidden'; act(() => { document.dispatchEvent(new Event('visibilitychange')); }); };
const show = () => { visibility = 'visible'; act(() => { document.dispatchEvent(new Event('visibilitychange')); }); };
const pagehide = () => act(() => { window.dispatchEvent(new Event('pagehide')); });

beforeAll(() => {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visibility });
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => visibility === 'hidden' });
});
beforeEach(() => {
  calls = [];
  visibility = 'visible';
  nowMs = 1764000000000;
  Date.now = () => nowMs;
  container = document.createElement('div');
  document.body.appendChild(container);
  act(() => { root = createRoot(container); });
});
afterEach(() => { act(() => root.unmount()); container.remove(); Date.now = realNow; });

// ---------------------------------------------------------------- the muted preview

it('CONTROL: an inline player that is NOT a muted preview saves exactly as it always did', () => {
  mount(<VideoEmbed source={fileSource} title="Week 4 class" autoplay onWatchBeat={onBeat} />);
  filePlay(0, 20);
  // Without this passing, every "zero beats" assertion below would also pass on a harness that
  // simply cannot see a save.
  expect(calls.length).toBeGreaterThan(0);
  expect(credited()).toBeGreaterThan(10);
});

it('a muted preview the learner never started saves NOTHING, however long it plays', () => {
  mount(<VideoEmbed source={fileSource} title="Week 4 class" autoplay mutedPreview onWatchBeat={onBeat} />);
  filePlay(0, 40);      // 40 seconds, well past two flush windows
  expect(calls).toEqual([]);
});

it('a muted preview sends no exit beat either, on a closed tab or a backgrounded app', () => {
  mount(<VideoEmbed source={fileSource} title="Week 4 class" autoplay mutedPreview onWatchBeat={onBeat} />);
  filePlay(0, 12);      // under the flush window: exactly the time an exit beat exists to rescue
  hide();
  pagehide();
  expect(calls).toEqual([]);
});

it('unmuting starts the saving, and pays for nothing before it', () => {
  mount(<VideoEmbed source={fileSource} title="Week 4 class" autoplay mutedPreview onWatchBeat={onBeat} />);
  filePlay(0, 20);
  expect(calls).toEqual([]);
  unmute();
  filePlay(20.5, 40);   // ~19.5s of chosen, unmuted watching
  expect(calls.length).toBeGreaterThan(0);
  // The point of the assertion: the first beat after the unmute must not carry the 20 silent
  // seconds that came before it. A buffer that accumulated in silence would read ~35 here.
  expect(credited()).toBeLessThan(21);
  expect(credited()).toBeGreaterThan(10);
});

it('re-muting does not take back credit already earned, and does not stop the saving', () => {
  mount(<VideoEmbed source={fileSource} title="Week 4 class" autoplay mutedPreview onWatchBeat={onBeat} />);
  unmute();
  filePlay(0, 20);
  const earned = credited();
  expect(earned).toBeGreaterThan(10);
  const el = video();
  Object.defineProperty(el, 'muted', { configurable: true, value: true });
  act(() => { el.dispatchEvent(new Event('volumechange')); });
  filePlay(20.5, 40);
  // Muting a lesson you are already watching is a volume choice, not a retraction of intent.
  expect(credited()).toBeGreaterThan(earned);
});

it('IDEMPOTENCY: mounting the preview twice saves nothing twice', () => {
  mount(<VideoEmbed source={fileSource} title="Week 4 class" autoplay mutedPreview onWatchBeat={onBeat} />);
  filePlay(0, 20);
  act(() => { root.unmount(); });
  container.remove();
  container = document.createElement('div');
  document.body.appendChild(container);
  act(() => { root = createRoot(container); });
  mount(<VideoEmbed source={fileSource} title="Week 4 class" autoplay mutedPreview onWatchBeat={onBeat} />);
  filePlay(0, 20);
  expect(calls).toEqual([]);
});

it('a muted preview on a cross-origin iframe stays silent, because no unmute is observable there', () => {
  mount(<VideoEmbed source={ytSource} title="Week 4 class" autoplay mutedPreview onWatchBeat={onBeat} fallbackDurationS={600} />);
  ytPlay(0, 40);
  expect(calls).toEqual([]);
});

it('an audio-only source escapes the preview on an unmute too, not just a video element', () => {
  // That branch keys its own mute off a stored preference, so it can be unmuted from the first
  // frame while the caller still calls it a preview. Without its own escape, such a card could
  // never earn anything for the life of the mount.
  expect(audioSource?.kind).toBe('file');
  mount(<VideoEmbed source={audioSource} title="Episode 7" autoplay mutedPreview onWatchBeat={onBeat} />);
  const el = audio();
  expect(el).not.toBeNull();
  const audioTick = (t: number) => {
    Object.defineProperty(el, 'currentTime', { configurable: true, value: t });
    Object.defineProperty(el, 'duration', { configurable: true, value: 600 });
    act(() => { el.dispatchEvent(new Event('timeupdate')); });
  };
  for (let t = 0; t <= 20; t += 0.5) audioTick(t);
  expect(calls).toEqual([]);
  // A getter/setter, not a fixed value: unmuting this branch also writes the stored podcast
  // preference, so React re-renders and assigns `muted` back onto the element. A non-writable
  // stub would make the test fail inside React rather than on the behavior being tested.
  let muted = true;
  Object.defineProperty(el, 'muted', { configurable: true, get: () => muted, set: (v: boolean) => { muted = v; } });
  muted = false;
  act(() => { el.dispatchEvent(new Event('volumechange')); });
  for (let t = 20.5; t <= 40; t += 0.5) audioTick(t);
  expect(calls.length).toBeGreaterThan(0);
  expect(credited()).toBeLessThan(21);     // and still nothing for the silent stretch
});

it('a caller that stops calling it a preview ends the suppression; calling it one again does not restore it', () => {
  const asPreview = (p: boolean) => <VideoEmbed source={fileSource} title="Week 4 class" autoplay mutedPreview={p} onWatchBeat={onBeat} />;
  mount(asPreview(true));
  filePlay(0, 20);
  expect(calls).toEqual([]);
  mount(asPreview(false));
  filePlay(20.5, 40);
  const earned = credited();
  expect(earned).toBeGreaterThan(10);
  mount(asPreview(true));
  filePlay(40.5, 60);
  // Documented asymmetry, pinned here so it cannot drift: suppression is a starting state, not a
  // switch. Re-asserting it mid-mount would silently stop measuring a learner who is watching.
  expect(credited()).toBeGreaterThan(earned);
});

it('M0: a tab that goes hidden and sends NOTHING while away credits none of the absence on return', () => {
  // The gate on `creditable` is not enough by itself. A frozen background frame sends no samples
  // at all, so the first one after the learner returns carries a playhead minutes ahead of a wall
  // clock that never moved, and the clock cap in watchCredit would wave the whole absence through.
  mount(<VideoEmbed source={fileSource} title="Week 4 class" autoplay onWatchBeat={onBeat} />);
  filePlay(0, 20);
  hide();
  const atHide = credited();
  elapse(280);                  // four and a half minutes really pass, with the frame frozen
  show();                       // nothing at all arrived while hidden
  filePlay(300, 320);           // the playhead is now five minutes further on
  // Without the sample being forgotten, the first tick here credits the whole 280-second absence:
  // the playhead moved 280s and the clock allows 280 * 2.5, so the cap waves it straight through.
  expect(credited() - atHide).toBeLessThan(21);
});

it('CONTROL: that assertion can fail — the same jump WITHOUT a visibility change is credited', () => {
  // The guard being tested is tied to visibility returning. If the clock were not advancing, the
  // credit rule alone would refuse every large jump and the test above would pass on a broken
  // build, which is exactly what happened on the first attempt at it.
  mount(<VideoEmbed source={fileSource} title="Week 4 class" autoplay onWatchBeat={onBeat} />);
  filePlay(0, 20);
  const before = credited();
  elapse(280);
  fileTick(300);                // a lone sample 280s later, no hide/show in between
  filePlay(300.5, 320);
  expect(credited() - before).toBeGreaterThan(100);
});

// ---------------------------------------------------------------- M0: the hidden tab

it('M0 + PF2.2: unmuting after a frozen hidden window does not pay for the absence', () => {
  // The narrow path the visibility handler cannot reach, and the ticket's own headline case: the
  // thing playing muted in a hidden tab IS the scroll-by preview. While suppressed, the handler
  // that forgets the last sample is never attached, so without forgetting on the unmute as well,
  // the first tick after it carries the whole absence - the playhead moved five minutes and so did
  // the clock, so the cap in watchCredit allows it straight through.
  mount(<VideoEmbed source={fileSource} title="Week 4 class" autoplay mutedPreview onWatchBeat={onBeat} />);
  filePlay(0, 20);
  expect(calls).toEqual([]);
  hide();
  elapse(280);                  // a muted frame is exactly the kind a browser freezes
  show();
  unmute();                     // the learner comes back and chooses to watch
  filePlay(300, 320);
  expect(calls.length).toBeGreaterThan(0);
  expect(calls[0][0].delta_s).toBeLessThan(21);   // the 280 silent seconds are not in it
  expect(credited()).toBeLessThan(21);
});

it('M0: a hidden tab earns nothing on the YouTube player channel, and the return credits only the gap after it', () => {
  mount(<VideoEmbed source={ytSource} title="Week 4 class" autoplay onWatchBeat={onBeat} fallbackDurationS={600} />);
  ytPlay(0, 20);
  const beforeHiding = credited();
  expect(beforeHiding).toBeGreaterThan(10);     // visible playback is paid, as it always was

  hide();
  const atHide = credited();                    // the exit beat flushes what was already watched
  ytPlay(20.5, 300);                            // four and a half minutes of a hidden tab
  expect(credited()).toBe(atHide);              // and not one second of it counts

  show();
  ytPlay(300.5, 320);
  // Returning credits the newly watched seconds, never the absence: ~19.5s, not ~300s.
  expect(credited() - atHide).toBeLessThan(21);
});

it('M0: a hidden tab earns nothing on a direct-file player either', () => {
  mount(<VideoEmbed source={fileSource} title="Week 4 class" autoplay onWatchBeat={onBeat} />);
  filePlay(0, 20);
  hide();
  const atHide = credited();
  filePlay(20.5, 100);
  expect(credited()).toBe(atHide);
});

it('M0: a hidden tab still records WHERE the learner is, so the resume point is not lost', () => {
  mount(<VideoEmbed source={fileSource} title="Week 4 class" autoplay onWatchBeat={onBeat} />);
  filePlay(0, 20);
  hide();
  filePlay(20.5, 90);
  show();
  filePlay(90.5, 108);
  const last = calls[calls.length - 1][0];
  // Credit stopped while hidden; the playhead did not. Anything else would drag a learner who
  // backgrounded the tab back to minute 0 on their next visit.
  expect(last.position_s).toBeGreaterThan(90);
});
