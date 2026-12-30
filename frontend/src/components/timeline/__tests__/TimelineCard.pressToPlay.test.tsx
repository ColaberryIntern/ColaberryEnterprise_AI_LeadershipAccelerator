/**
 * Press to play: a WATCH-GATE video tile plays only when the student presses it.
 *
 * Reported by the QA tester on the Platform Fixes ticket "muted tile autoplays when it scrolls
 * into view" (retest, 29 Dec 2026, Safari, a Week 8 card). Ali chose press-to-play the same day.
 * The muted viewport preview was the cause of every symptom in that retest:
 *
 *  - it played on the page without the card being opened;
 *  - left playing and scrolled back, it restarted at the old saved spot (0:58), because a muted
 *    preview saves nothing, so the spot never moved;
 *  - paused and scrolled back, it came back as a fresh player stuck loading;
 *  - YouTube's speaker icon misreported the muted autoplay.
 *
 * Each test below is one of those, asserted at the tile/player boundary with the player stubbed.
 * The observer is driven by hand, because "it scrolled into view" is the input that caused it.
 */
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

/** What the tile hands its player, per render while mounted. */
const seen: Array<{ autoplay?: boolean; muted?: boolean; mutedPreview?: boolean; hasSaver: boolean; resumeAtS?: number | null }> = [];
jest.mock('../VideoEmbed', () => ({
  __esModule: true,
  default: (props: any) => {
    seen.push({ autoplay: props.autoplay, muted: props.muted, mutedPreview: props.mutedPreview, hasSaver: !!props.onWatchBeat, resumeAtS: props.resumeAtS });
    return <div data-testid="player" />;
  },
}));
jest.mock('../../../pages/portal/runtime/runtimeApi', () => ({
  ...jest.requireActual('../../../pages/portal/runtime/runtimeApi'),
  runtimeApi: {
    ...jest.requireActual('../../../pages/portal/runtime/runtimeApi').runtimeApi,
    mediaVerdict: () => Promise.resolve({ watched_pct: 0, required_pct: 75, met: false }),
    mediaWatch: () => Promise.resolve({ watched_pct: 0, required_pct: 75, met: false }),
  },
}));
jest.mock('../../../utils/portalApi', () => ({ __esModule: true, default: { post: jest.fn(), get: jest.fn() } }));

let fire: ((intersecting: boolean) => void) | null = null;
(globalThis as any).IntersectionObserver = class {
  constructor(private cb: (entries: Array<{ isIntersecting: boolean }>) => void) {
    fire = (intersecting: boolean) => this.cb([{ isIntersecting: intersecting }]);
  }
  observe() {}
  unobserve() {}
  disconnect() {}
};

import TimelineCard, { type TimelineFeedCard } from '../TimelineCard';
import { suspendInlinePlayback, __resetInlinePlaybackSuspensionForTests } from '../inlinePlaybackSuspension';

const videoCard = (overrides: Partial<TimelineFeedCard> = {}): TimelineFeedCard => ({
  id: 'c8', type: 'video', student_label: 'Lesson', render_band: 'video',
  title: 'CI/CD Tutorial', subtitle: null, description: null, week: 8, bucket: 'learn', order: 0,
  difficulty: 'core', estimated_time: 7, points: { learning: 10 }, competencies: [],
  status: 'in_progress', quiz_score: null, completed_at: null,
  video: { url: 'https://www.youtube.com/watch?v=abc', presenter: null, poster: null, duration_seconds: 373 },
  image: null, content: null, blog: null, type_thumbnail: null, capabilities: [], author: null,
  watch: { watched_pct: 16, required_pct: 75, met: false, position_s: 140, duration_s: 373 },
  ...overrides,
} as TimelineFeedCard);

let container: HTMLDivElement;
let root: Root;
let opened: TimelineFeedCard[] = [];

const mount = async (c: TimelineFeedCard = videoCard()) => {
  await act(async () => {
    root.render(<TimelineCard card={c} onOpen={(x) => { opened.push(x); }} onComplete={async () => {}} />);
  });
};
const isPlaying = () => Boolean(container.querySelector('.mthumb.playing [data-testid="player"]'));
const tileButton = () => container.querySelector('button.mthumb') as HTMLButtonElement | null;
const press = async () => { await act(async () => { tileButton()!.click(); }); };
const scroll = async (inView: boolean) => { await act(async () => { fire!(inView); }); };

beforeEach(() => {
  seen.length = 0;
  opened = [];
  fire = null;
  __resetInlinePlaybackSuspensionForTests();
  container = document.createElement('div');
  document.body.appendChild(container);
  act(() => { root = createRoot(container); });
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  __resetInlinePlaybackSuspensionForTests();
});

describe('a watch-gate video tile', () => {
  it('does NOT start playing when it scrolls into view', async () => {
    await mount();
    await scroll(true);
    expect(isPlaying()).toBe(false);
    expect(seen).toEqual([]);
    expect(tileButton()?.getAttribute('aria-label')).toBe('Play CI/CD Tutorial');
  });

  it('plays right here when pressed: with sound, saving, and from where the student left off', async () => {
    await mount();
    await scroll(true);
    await press();
    expect(isPlaying()).toBe(true);
    const p = seen[seen.length - 1];
    expect(p.autoplay).toBe(true);
    expect(p.muted).toBe(false);          // the press is the play intent: no muted start
    expect(p.mutedPreview).toBeFalsy();   // and it is not a preview, so it earns credit
    expect(p.hasSaver).toBe(true);
    expect(p.resumeAtS).toBe(140);
    expect(opened).toEqual([]);           // pressing the tile plays it; it does not open the drawer
  });

  it('stops when scrolled away, and does NOT restart by itself when it comes back', async () => {
    await mount();
    await scroll(true);
    await press();
    await scroll(false);
    expect(isPlaying()).toBe(false);
    const mounts = seen.length;
    await scroll(true);
    expect(isPlaying()).toBe(false);
    expect(seen.length).toBe(mounts);      // no new player was built on re-entry
  });

  it('plays again when pressed after coming back', async () => {
    await mount();
    await scroll(true);
    await press();
    await scroll(false);
    await scroll(true);
    await press();
    expect(isPlaying()).toBe(true);
  });

  it('stops when a drawer opens over it, and stays stopped after the drawer closes', async () => {
    await mount();
    await scroll(true);
    await press();
    let release: () => void = () => {};
    await act(async () => { release = suspendInlinePlayback(); });
    expect(isPlaying()).toBe(false);
    await act(async () => { release(); });
    expect(isPlaying()).toBe(false);
  });

  it('a locked card does nothing when pressed', async () => {
    await mount(videoCard({ status: 'locked' }));
    // A locked card attaches no viewport observer at all, so there is nothing to scroll.
    await press();
    expect(isPlaying()).toBe(false);
    expect(opened).toEqual([]);
  });

  it('CONTROL: a video card with no watch gate still opens the drawer on press, as before', async () => {
    await act(async () => {
      root.render(<TimelineCard card={videoCard()} onOpen={(x) => { opened.push(x); }} />);
    });
    expect(tileButton()?.getAttribute('aria-label')).toBe('Open CI/CD Tutorial');
    await press();
    expect(opened.map((c) => c.id)).toEqual(['c8']);
  });
});
