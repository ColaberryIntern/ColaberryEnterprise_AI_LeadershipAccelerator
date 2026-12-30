/**
 * Does a media tile stop playing when a drawer opens over it?
 *
 * Reported by the QA tester: open a video card and the tile keeps playing behind
 * the open card. The Open button does pause the tile, but the tile's viewport
 * effect set it straight back — the tile is still geometrically inside the
 * viewport, merely covered, so IntersectionObserver still calls it in view.
 *
 * This test drives the IntersectionObserver by hand, because that is the input
 * that caused the bug: the assertion worth making is not "suspension flips a
 * boolean" (inlinePlaybackSuspension.test.ts covers that) but "a tile that
 * believes it is in view still stops".
 */
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

jest.mock('../../../pages/portal/runtime/runtimeApi', () => ({
  ...jest.requireActual('../../../pages/portal/runtime/runtimeApi'),
  runtimeApi: {
    ...jest.requireActual('../../../pages/portal/runtime/runtimeApi').runtimeApi,
    mediaVerdict: jest.fn(),
    mediaWatch: jest.fn(),
  },
}));
jest.mock('../../../utils/portalApi', () => ({ __esModule: true, default: { post: jest.fn(), get: jest.fn() } }));
// The player itself is not under test; stub it so this stays about playback state.
jest.mock('../VideoEmbed', () => ({ __esModule: true, default: () => <div data-testid="player" /> }));

/** A controllable IntersectionObserver, so the test can put the tile "in view". */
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
import {
  suspendInlinePlayback,
  __resetInlinePlaybackSuspensionForTests,
} from '../inlinePlaybackSuspension';

const videoCard = (): TimelineFeedCard => ({
  id: 'c1', type: 'video', student_label: 'Lesson', render_band: 'video',
  title: 'Week 4 class', subtitle: null, description: null, week: 4, bucket: 'learn', order: 0,
  difficulty: 'core', estimated_time: 20, points: { learning: 10 }, competencies: [],
  status: 'available', quiz_score: null, completed_at: null,
  video: { url: 'https://www.youtube.com/watch?v=abc', presenter: null, poster: null, duration_seconds: 1200 },
  image: null, content: null, blog: null, type_thumbnail: null, capabilities: [], author: null,
} as TimelineFeedCard);

let container: HTMLDivElement;
let root: Root;

/**
 * A video tile swaps its poster for `.mthumb.playing` wrapping the player exactly
 * while it is previewing inline, so that class is the playback state in the DOM.
 * The stubbed player inside it is asserted too, so this cannot pass on the
 * wrapper alone if the branch ever stops rendering a player.
 */
const isPlaying = () => {
  const playing = container.querySelector('.mthumb.playing');
  return Boolean(playing && playing.querySelector('[data-testid="player"]'));
};

beforeEach(async () => {
  jest.clearAllMocks();
  __resetInlinePlaybackSuspensionForTests();
  fire = null;
  container = document.createElement('div');
  document.body.appendChild(container);
  act(() => { root = createRoot(container); });
  await act(async () => {
    // No onComplete: a card with no watch gate keeps VIEWPORT autoplay, which is the behavior these
    // tests pin. A watch-gate card is press-to-play since 29 Dec 2026; its drawer behavior is
    // covered in TimelineCard.pressToPlay.test.tsx.
    root.render(<TimelineCard card={videoCard()} onOpen={() => {}} />);
  });
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  __resetInlinePlaybackSuspensionForTests();
});

describe('a tile covered by an open drawer', () => {
  it('plays while in view with nothing covering it (the behavior being preserved)', async () => {
    await act(async () => { fire!(true); });
    expect(isPlaying()).toBe(true);
  });

  it('stops when a drawer opens, even though it is still in view', async () => {
    await act(async () => { fire!(true); });
    expect(isPlaying()).toBe(true);

    await act(async () => { suspendInlinePlayback(); });

    // The regression: `inView` is still true here. Before the fix the viewport
    // effect restarted the preview the Open button had just stopped.
    expect(isPlaying()).toBe(false);
  });

  it('does not start playing while a drawer is already open and the tile scrolls into view', async () => {
    await act(async () => { suspendInlinePlayback(); });
    await act(async () => { fire!(true); });
    expect(isPlaying()).toBe(false);
  });

  it('resumes once the drawer closes and the tile is still in view', async () => {
    await act(async () => { fire!(true); });
    let release: () => void = () => {};
    await act(async () => { release = suspendInlinePlayback(); });
    expect(isPlaying()).toBe(false);

    await act(async () => { release(); });
    expect(isPlaying()).toBe(true);
  });

  it('stays stopped after the drawer closes if the tile has scrolled away', async () => {
    await act(async () => { fire!(true); });
    let release: () => void = () => {};
    await act(async () => { release = suspendInlinePlayback(); });
    await act(async () => { fire!(false); });
    await act(async () => { release(); });
    expect(isPlaying()).toBe(false);
  });
});
