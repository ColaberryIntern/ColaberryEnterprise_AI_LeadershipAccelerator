/**
 * PF2.1, acceptance criterion 3, asserted on BEHAVIOR: watch progress is still recorded after the
 * card is complete.
 *
 * `watchOwnership.test.tsx` also asserts this, but it does so by regexing the saver declarations
 * in the source. That is a test of the source text: it passes if the words are right, and it would
 * keep passing if the saver were correct on the page and broken in the component. The criterion is
 * about a save reaching the server, so this file mounts the real `RuntimeWorkspace` with a card
 * whose progress is `completed`, takes the `onWatchBeat` the component actually hands its player,
 * calls it, and asserts the save fired.
 *
 * This is the surface where the bug was live. The 75% freeze -- gating the heartbeat on
 * completion, so `watched_pct` stops at the unlock threshold while the student keeps watching --
 * had already been found and fixed twice, in `CardDetailBody` and `TimelineCard`, each time with a
 * paragraph left behind explaining it. `RuntimeWorkspace` still carried `card && !completed`, so a
 * card completed HERE stopped measuring at the moment its points were collected.
 *
 * `VideoEmbed` is mocked to capture the prop rather than to simulate playback: the accumulator and
 * the provider channels are `VideoEmbed`'s own tested business, and what PF2.1 changed is which
 * callback this component passes down and whether it survives completion.
 */
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';
import type { WatchBeatPayload, WatchBeatMeta } from '../../../../components/timeline/VideoEmbed';
import { resetWatchOwnership } from '../../../../components/timeline/watchOwnership';

type Saver = ((b: WatchBeatPayload, m?: WatchBeatMeta) => void | Promise<unknown>) | undefined;

let mockCard: Record<string, unknown> = {};
let mockStatus = 'completed';
let captured: Saver;
const watchCalls: WatchBeatPayload[] = [];

jest.mock('react-router-dom', () => ({
  __esModule: true,
  useParams: () => ({ cardId: 'c-video-1' }),
  useNavigate: () => () => { /* no navigation in these tests */ },
  useLocation: () => ({ state: null }),
}));

jest.mock('../runtimeApi', () => ({
  __esModule: true,
  runtimeApi: {
    open: () => Promise.resolve({ card: mockCard, progress: { status: mockStatus, completed_at: null } }),
    readiness: () => Promise.resolve({
      employment: { overall: 0, band: 'Developing', employer_gaps: [], skills: [] },
      certification: { pass_probability: 0 }, journey: { focus_stage: 'Foundations' },
      evidence: { github: { commits: 0, repos: 0, prs: 0 }, portfolio: { entries: 0, artifacts: 0 } },
      progression: { xp: { builder: 0, learning: 0, community: 0 } },
    }),
    nudge: () => Promise.resolve({ message: null }),
    comments: () => Promise.resolve({ comments: [] }),
    notes: () => Promise.resolve([]),
    watch: (_id: string, beat: WatchBeatPayload) => { watchCalls.push(beat); return Promise.resolve(null); },
    watchVerdict: () => Promise.resolve(null),
  },
}));

// Capture the saver this surface hands its player. Rendering nothing keeps jsdom out of iframe
// and postMessage territory, which is VideoEmbed's own suite's job.
jest.mock('../../../../components/timeline/VideoEmbed', () => ({
  __esModule: true,
  default: (props: { onWatchBeat?: Saver }) => { captured = props.onWatchBeat; return null; },
}));

jest.mock('../../../../components/campus/CampusContext', () => ({
  __esModule: true,
  useCampus: () => ({ active: false, settings: { workplaceNames: false }, openMap: () => {}, planStops: [] }),
}));
jest.mock('../../../../components/campus/home/useHomeFacts', () => ({
  __esModule: true, useHomeFacts: () => ({ firstName: 'Ali', fullName: '', initials: 'A' }),
}));

import RuntimeWorkspace from '../RuntimeWorkspace';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
(Element.prototype as unknown as { scrollIntoView: () => void }).scrollIntoView = () => { /* no layout in jsdom */ };

/** A video card: `render_band: 'media'` is one of the workspace's VIDEO_BANDS. */
const videoCard = (over: Record<string, unknown> = {}) => ({
  id: 'c-video-1', type: 'video', title: 'Claude Code in Action', subtitle: null,
  description: '', student_label: 'Video', render_band: 'media',
  estimated_time: 10, competencies: [], evidence_required: false,
  video: { url: 'https://www.youtube.com/watch?v=abc123', title: 'Claude Code in Action', poster: null, duration_seconds: 600 },
  blog: null, content: null, course: null, points: { learning: 10 }, week_title: null,
  image: null, type_thumbnail: null, ...over,
});

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  resetWatchOwnership();
  captured = undefined;
  watchCalls.length = 0;
  container = document.createElement('div');
  document.body.appendChild(container);
  act(() => { root = createRoot(container); });
});
afterEach(() => { act(() => root.unmount()); container.remove(); });

const render = async () => {
  await act(async () => { root.render(<RuntimeWorkspace />); });
  await act(async () => { await Promise.resolve(); });
};

const beat: WatchBeatPayload = { delta_s: 15, position_s: 480, duration_s: 600, provider: 'youtube' };

describe('the workspace keeps measuring a video after the card is complete', () => {
  it('hands its player a saver at all when the card is COMPLETED, and the save reaches the API', async () => {
    mockStatus = 'completed';
    mockCard = videoCard();
    await render();

    // The bug was `undefined` here: no callback, so VideoEmbed tore its tracking effect down and
    // the student's remaining 25% was never measured.
    expect(typeof captured).toBe('function');

    await act(async () => { await (captured!(beat) as Promise<unknown>); });
    expect(watchCalls).toEqual([beat]);
  });

  it('still measures an INCOMPLETE card, so the fix did not trade one state for the other', async () => {
    mockStatus = 'available';
    mockCard = videoCard();
    await render();

    expect(typeof captured).toBe('function');
    await act(async () => { await (captured!(beat) as Promise<unknown>); });
    expect(watchCalls).toEqual([beat]);
  });

  it('CONTROL: a non-video card gets no saver, so "a function" is not what this test always sees', async () => {
    mockStatus = 'available';
    mockCard = videoCard({ render_band: 'overview', type: 'announcement', video: null });
    await render();

    // Without this control the first two assertions would pass against a component that handed
    // every card a saver, which would prove nothing about the completion branch.
    expect(captured).toBeUndefined();
    expect(watchCalls).toEqual([]);
  });

  it('a completed card saves only ONE beat per distinct payload, ownership rule included', async () => {
    mockStatus = 'completed';
    mockCard = videoCard();
    await render();

    await act(async () => { await (captured!(beat) as Promise<unknown>); });
    act(() => { captured!({ ...beat }); });   // a redelivery of the same payload
    expect(watchCalls).toEqual([beat]);
  });
});
