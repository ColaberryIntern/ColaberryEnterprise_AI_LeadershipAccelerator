/**
 * RI-2 bug (c), workspace half: the hero shows the AUTHOR's picture, not the type's stock art.
 *
 * A student reported that "the banner image set via Image URL does not render". The feed tile
 * reads `card.image` and always has; this surface did not. Two things were wrong on the way
 * here, and both are asserted:
 *
 *   1. `runtimeService.openCard` never sent `image` at all -- only `type_thumbnail`, the TYPE's
 *      stock banner. That half is pinned in the backend suite.
 *   2. This component read `card.type_thumbnail` alone, so even once the field arrived the
 *      author's picture would have lost to the type's. That half is pinned here.
 *
 * The fallback is tested as deliberately as the fix: every card with no Image URL of its own
 * still shows the type's banner exactly as before, which is the regression a naive swap would
 * have shipped.
 */
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';

/** Mutated per test, then read by the mocked `open`. */
let mockCard: Record<string, unknown> = {};

jest.mock('react-router-dom', () => ({
  __esModule: true,
  useParams: () => ({ cardId: 'c9' }),
  useNavigate: () => () => { /* no navigation in these tests */ },
  useLocation: () => ({ state: null }),
}));
jest.mock('../runtimeApi', () => ({
  __esModule: true,
  runtimeApi: {
    open: () => Promise.resolve({ card: mockCard, progress: { status: 'available', completed_at: null } }),
    readiness: () => Promise.resolve({
      employment: { overall: 0, band: 'Developing', employer_gaps: [], skills: [] },
      certification: { pass_probability: 0 }, journey: { focus_stage: 'Foundations' },
      evidence: { github: { commits: 0, repos: 0, prs: 0 }, portfolio: { entries: 0, artifacts: 0 } },
      progression: { xp: { builder: 0, learning: 0, community: 0 } },
    }),
    nudge: () => Promise.resolve({ message: null }),
    comments: () => Promise.resolve({ comments: [] }),
    notes: () => Promise.resolve([]),
    watch: () => Promise.resolve(null),
    watchVerdict: () => Promise.resolve(null),
  },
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

/**
 * An ANNOUNCEMENT card -- the kind the student's report was about. No `content.body_html`, so
 * the workspace does not treat it as a filling lesson and the hero is the surface under test.
 */
const announcement = (over: Record<string, unknown> = {}) => ({
  id: 'c9', type: 'announcement', title: 'Skilljar is closing', subtitle: null,
  description: 'Read before Monday.', student_label: 'Announcement', render_band: 'overview',
  estimated_time: 2, competencies: [], evidence_required: false, video: null, blog: null,
  content: null, course: null, points: { learning: 0 }, week_title: null,
  image: null, type_thumbnail: null, ...over,
});

let container: HTMLDivElement;
let root: Root;
beforeEach(() => { container = document.createElement('div'); document.body.appendChild(container); act(() => { root = createRoot(container); }); });
afterEach(() => { act(() => root.unmount()); container.remove(); });

const render = async () => {
  await act(async () => { root.render(<RuntimeWorkspace />); });
  // One more flush for the open/readiness promises the component chains on mount.
  await act(async () => { await Promise.resolve(); });
};
const heroSrc = () => (container.querySelector('img[alt=""]') as HTMLImageElement | null)?.getAttribute('src') ?? null;

describe('the workspace hero prefers the author picture', () => {
  it("shows the AUTHOR's Image URL when the card has one -- the reported bug", async () => {
    mockCard = announcement({ image: 'https://cdn.test/author-banner.png', type_thumbnail: 'https://cdn.test/type-art.png' });
    await render();
    expect(heroSrc()).toBe('https://cdn.test/author-banner.png');
  });

  it("falls back to the TYPE's banner when the author set none -- no regression", async () => {
    // The naive version of this fix (replace the field instead of preferring it) would leave
    // every one of these cards with no picture at all.
    mockCard = announcement({ image: null, type_thumbnail: 'https://cdn.test/type-art.png' });
    await render();
    expect(heroSrc()).toBe('https://cdn.test/type-art.png');
  });

  it('renders no hero when there is no picture of either kind', async () => {
    mockCard = announcement();
    await render();
    expect(container.querySelector('img[alt=""]')).toBeNull();
  });

  it('ignores an empty-string Image URL rather than rendering a broken image', async () => {
    mockCard = announcement({ image: '', type_thumbnail: 'https://cdn.test/type-art.png' });
    await render();
    expect(heroSrc()).toBe('https://cdn.test/type-art.png');
  });
});
