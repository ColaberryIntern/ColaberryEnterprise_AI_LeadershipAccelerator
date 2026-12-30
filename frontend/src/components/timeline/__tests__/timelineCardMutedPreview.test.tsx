/**
 * PF2.2, the caller's half: WHICH tiles are muted previews.
 *
 * The suppression in VideoEmbed is deliberately not something the player guesses — the drawer
 * passes `autoplay` too (the click that opened it IS play intent), so autoplay cannot tell a
 * preview from a lesson. The tile is the only place that knows, and it knows because this branch
 * exists at all: for a video card nothing but the viewport observer ever starts inline playback.
 *
 * Two things are asserted here, at the prop boundary between the tile and the player:
 *
 *  - A card on the WATCH GATE scrolls into view and NO player mounts at all (press-to-play, Ali,
 *    29 Dec 2026). PF2.2 used to mark that preview silent; the preview itself is now gone, and
 *    TimelineCard.pressToPlay.test.tsx covers what pressing play does.
 *  - An AMBIENT TESTIMONIAL is left exactly as it was. It reports on the media gate rather than
 *    the card gate, where the tile IS the experience rather than a preview of one, and PF2.2 puts
 *    that path out of scope. A change that suppressed it too would pass every assertion in
 *    videoEmbedMutedPreview and still break a path this ticket promised not to touch.
 */
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

/** Captures what the tile hands its player, per mount. */
const seen: Array<{ mutedPreview?: boolean; muted?: boolean; hasSaver: boolean }> = [];
jest.mock('../VideoEmbed', () => ({
  __esModule: true,
  default: (props: any) => {
    seen.push({ mutedPreview: props.mutedPreview, muted: props.muted, hasSaver: !!props.onWatchBeat });
    return null;
  },
}));
// Plain arrow functions, NOT jest.fn(): this project's CRA jest config sets `resetMocks`, which
// strips an implementation attached with mockResolvedValue before each test runs. A reset mock
// returns undefined, and the ambient path calls `.then` on what it gets back.
jest.mock('../../../pages/portal/runtime/runtimeApi', () => ({
  ...jest.requireActual('../../../pages/portal/runtime/runtimeApi'),
  runtimeApi: {
    ...jest.requireActual('../../../pages/portal/runtime/runtimeApi').runtimeApi,
    mediaVerdict: () => Promise.resolve({ watched_pct: 0, required_pct: 75, met: false }),
    mediaWatch: () => Promise.resolve({ watched_pct: 0, required_pct: 75, met: false }),
  },
}));
jest.mock('../../../utils/portalApi', () => ({ __esModule: true, default: { post: jest.fn(), get: jest.fn() } }));

/** An observer the test drives, so a card can actually be scrolled into view. */
let intersect: ((entries: Array<{ isIntersecting: boolean }>) => void) | null = null;
(globalThis as any).IntersectionObserver = class {
  constructor(cb: any) { intersect = cb; }
  observe() {}
  unobserve() {}
  disconnect() {}
};

import TimelineCard, { type TimelineFeedCard } from '../TimelineCard';

function card(overrides: Partial<TimelineFeedCard> = {}): TimelineFeedCard {
  return {
    id: 'c1', type: 'video', student_label: 'Lesson', render_band: 'video',
    title: 'Week 4 class', subtitle: null, description: null, week: 4, bucket: 'learn', order: 0,
    difficulty: 'core', estimated_time: 20, points: { learning: 10 }, competencies: [],
    status: 'in_progress', quiz_score: null, completed_at: null,
    video: { url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', presenter: null, poster: null, duration_seconds: 1200 },
    image: null, content: null, blog: null, type_thumbnail: null, capabilities: [], author: null,
    ...overrides,
  };
}

let container: HTMLDivElement;
let root: Root;

/** Mount the tile, then scroll it into view, which is the only way this branch renders. */
const scrollIntoView = async (c: TimelineFeedCard) => {
  act(() => {
    root.render(<TimelineCard card={c} onComplete={async () => {}} onOpen={() => {}} onWorkspace={() => {}} />);
  });
  act(() => { intersect?.([{ isIntersecting: true }]); });
  // The ambient path hydrates its percentage from the server on mount; flushing that promise
  // inside act keeps its setState out of React's "update not wrapped in act" warning.
  await act(async () => { await Promise.resolve(); });
};

beforeEach(() => {
  seen.length = 0;
  intersect = null;
  container = document.createElement('div');
  document.body.appendChild(container);
  act(() => { root = createRoot(container); });
});
afterEach(() => { act(() => root.unmount()); container.remove(); });

it('a watch-gated card scrolling into view mounts NO player: it waits for the student to press play', async () => {
  await scrollIntoView(card());
  expect(seen).toEqual([]);
  expect(container.querySelector('button.mthumb')?.getAttribute('aria-label')).toMatch(/^Play /);
});

it('an ambient testimonial is UNCHANGED: it still saves, and is not marked a silent preview', async () => {
  await scrollIntoView(card({ id: 'testimonial:t7', type: 'testimonial', render_band: 'testimonial', points: { learning: 10 } }));
  const preview = seen[seen.length - 1];
  expect(preview).toBeDefined();
  expect(preview.hasSaver).toBe(true);
  expect(preview.mutedPreview).toBeFalsy();
  expect(preview.muted).toBe(true);          // still a muted viewport preview, as before
});

it('CONTROL: the observer really is what starts the testimonial preview, so its assertions are about a mounted player', () => {
  act(() => {
    root.render(<TimelineCard card={card({ id: 'testimonial:t7', type: 'testimonial', render_band: 'testimonial' })} onComplete={async () => {}} onOpen={() => {}} onWorkspace={() => {}} />);
  });
  // Nothing has scrolled into view yet, so the preview branch has not rendered and there is no
  // player to inspect. Without this, a test that asserted on `seen[last]` could be reading a
  // player mounted for some other reason entirely.
  expect(seen).toEqual([]);
});
