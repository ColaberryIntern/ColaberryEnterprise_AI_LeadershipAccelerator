/**
 * RI-2, the FOURTH surface: an announcement opened in the workspace renders its body as written.
 *
 * This one was found by a verifier AFTER the feed tile, the card drawer and the community
 * surfaces were fixed, and it is the most useful of the four to have caught. `RuntimeWorkspace`
 * rendered `<p>{card.description}</p>` -- a bare paragraph under `.rt-card p{margin:0}`, which
 * sets no `white-space`, so every newline collapsed and nothing parsed bold, lists or links:
 * exactly the defect the student reported on the tile, one click away from the surface that had
 * just been fixed. The commit that fixed the other three had even edited this same file, fourteen
 * lines above this branch.
 *
 * It is reachable for a plain announcement: `TimelineCard` offers the workspace button for any
 * unlocked non-community card, and a card with no media and no lesson body lands in this
 * fallback branch.
 *
 * The styling half is asserted too, because routing through `CardBody` alone would have produced
 * correct structure with no visual change at all: every `.cb-*` rule in `timeline.css` is scoped
 * under `.tl-de`, which the workspace is not inside, so the rules had to be delivered in this
 * surface's own stylesheet (`runtimeKit`'s `runtimeCss`).
 */
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';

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
import { runtimeCss } from '../runtimeKit';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
(Element.prototype as unknown as { scrollIntoView: () => void }).scrollIntoView = () => { /* no layout in jsdom */ };

const BODY = [
  'Week 1 starts Monday.',
  'Bring a laptop.',
  '',
  'Read **before** then.',
  '',
  '- a laptop',
  '- questions',
  '',
  'Details: https://colaberry.com/x',
].join('\n');

/** A plain announcement: no media, no lesson body, so it lands in the fallback branch. */
const announcement = (over: Record<string, unknown> = {}) => ({
  id: 'c9', type: 'announcement', title: 'Skilljar is closing', subtitle: null,
  description: BODY, student_label: 'Announcement', render_band: 'overview',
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
  await act(async () => { await Promise.resolve(); });
};

describe('the workspace renders an announcement body as the author wrote it', () => {
  it('keeps the newlines, the bold, the list and the link', async () => {
    mockCard = announcement();
    await render();

    const p = container.querySelector('.rt-card .cb-p') as HTMLElement;
    expect(p).not.toBeNull();
    // The text AND the property. Asserting the text alone would pass against the old bare <p>.
    expect(p.textContent).toContain('\n');
    expect(p.style.whiteSpace).toBe('pre-wrap');

    expect(container.querySelector('.rt-card strong')?.textContent).toBe('before');
    expect(Array.from(container.querySelectorAll('.rt-card .cb-ul li')).map((li) => li.textContent))
      .toEqual(['a laptop', 'questions']);

    const link = container.querySelector('.rt-card a.cb-link') as HTMLAnchorElement;
    expect(link.getAttribute('href')).toBe('https://colaberry.com/x');
    expect(link.getAttribute('rel')).toBe('noopener noreferrer');
  });

  it('renders the summary through the same renderer as the description', async () => {
    // Two adjacent blocks of author text. Parsing one and not the other would recreate the
    // surface-to-surface inconsistency this whole ticket is about.
    mockCard = announcement({ content: { summary: 'First.\nSecond.' }, description: 'Body.' });
    await render();
    const ps = Array.from(container.querySelectorAll('.rt-card .cb-p')) as HTMLElement[];
    expect(ps.length).toBe(2);
    expect(ps[0].textContent).toBe('First.\nSecond.');
    expect(ps[0].style.whiteSpace).toBe('pre-wrap');
  });

  it('still shows the placeholder line when there is no description', async () => {
    mockCard = announcement({ description: null });
    await render();
    expect(container.querySelector('.rt-card .cb-p')).toBeNull();
    expect(container.querySelector('.rt-muted')?.textContent)
      .toBe('Work through this activity, then complete it below.');
  });

  it("delivers the renderer's styles in THIS surface's stylesheet, not timeline.css", async () => {
    // Without these rules the markup is structurally right and visually unchanged -- the quiet
    // way this fix could have shipped looking like it worked.
    expect(runtimeCss).toContain('.rt-card .cb-p');
    expect(runtimeCss).toContain('.rt-card .cb-ul');
    expect(runtimeCss).toContain('.rt-card .cb-link');
    expect(runtimeCss).toContain('.rt-card .cb strong');
  });
});
