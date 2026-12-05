/**
 * RI-2: EVERY surface that renders an author-written body is actually wired to the shared
 * renderer -- asserted positively, one test per surface.
 *
 * WHY THIS FILE EXISTS, and it is not a nicety. A verifier mutation-tested the RI-2 commit and
 * reverted two of the five changed surfaces to their pre-fix code: `CardDetailBody`'s
 * `<p className="tld-desc">{card.description}</p>` and `RitualBody`'s bare `{s.value}`. The whole
 * 259-test `components/timeline` suite stayed GREEN for both. A control mutation in the same run
 * was killed, so those were real coverage holes, not a runner artifact.
 *
 * The reason the existing suite could not see them is worth recording: `RitualBody.sameAsDrawer`
 * compares the tile against the drawer, and both surfaces render through the SAME component -- so
 * parity still holds when both are equally wrong. A parity test cannot catch a fix reverted on
 * both sides at once. These tests assert the OUTPUT, not the agreement.
 *
 * Each test therefore does the same three things, per surface: a newline survives AND the element
 * is told to honor it (`pre-wrap` -- asserting the text alone passes against the old bare `<p>`
 * too, because `white-space` is the half that was broken), `**bold**` becomes a `<strong>`, and a
 * bare URL becomes an anchor that cannot hand the opener window away.
 */
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';

jest.mock('../../../utils/portalApi', () => ({ __esModule: true, default: { post: jest.fn(), get: jest.fn() } }));
jest.mock('../../../pages/portal/runtime/runtimeApi', () => ({
  __esModule: true,
  runtimeApi: {
    mediaVerdict: jest.fn().mockResolvedValue({ watched_pct: 0, required_pct: 75, met: false }),
    mediaWatch: jest.fn(),
    watchVerdict: jest.fn().mockResolvedValue(null),
    watch: jest.fn().mockResolvedValue(null),
  },
}));

import CardDetailBody from '../CardDetailBody';
import RitualBody from '../RitualBody';
import type { TimelineFeedCard } from '../TimelineCard';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
(globalThis as any).IntersectionObserver = class { observe() {} disconnect() {} unobserve() {} };
(Element.prototype as any).scrollIntoView = () => { /* no layout in jsdom */ };

/** An author-written body carrying all three of the reported defects at once. */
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

const card = (over: Partial<TimelineFeedCard> = {}): TimelineFeedCard => ({
  id: 'c1', type: 'announcement', student_label: 'Announcement', render_band: 'overview',
  title: 'Skilljar is closing', subtitle: null, description: BODY, week: 1, bucket: 'learn', order: 0,
  difficulty: 'core', estimated_time: 2, points: {}, competencies: [], status: 'available',
  quiz_score: null, completed_at: null, video: null, image: null, content: null, blog: null,
  type_thumbnail: null, capabilities: [], author: null, community_post_id: null, ...over,
});

let container: HTMLDivElement;
let root: Root;
beforeEach(() => { container = document.createElement('div'); document.body.appendChild(container); act(() => { root = createRoot(container); }); });
afterEach(() => { act(() => root.unmount()); container.remove(); });

/** The three properties, asserted against whatever root element the surface put them under. */
function expectRenderedBody(scope: string) {
  const p = container.querySelector(`${scope} .cb-p`) as HTMLElement;
  expect(p).not.toBeNull();
  expect(p.textContent).toContain('\n');
  expect(p.style.whiteSpace).toBe('pre-wrap');

  expect(container.querySelector(`${scope} strong`)?.textContent).toBe('before');

  const items = Array.from(container.querySelectorAll(`${scope} .cb-ul li`)).map((li) => li.textContent);
  expect(items).toEqual(['a laptop', 'questions']);

  const link = container.querySelector(`${scope} a.cb-link`) as HTMLAnchorElement;
  expect(link.getAttribute('href')).toBe('https://colaberry.com/x');
  expect(link.getAttribute('rel')).toBe('noopener noreferrer');
}

describe('the card drawer renders the body through the shared renderer', () => {
  it('keeps the newlines, the bold, the list and the link', async () => {
    // `preview` skips the content fetch, which is not what this test is about.
    await act(async () => { root.render(<CardDetailBody card={card()} preview />); });
    expectRenderedBody('.cb.tld-desc');
  });

  it('still shows the empty-state line when there is no description at all', async () => {
    await act(async () => { root.render(<CardDetailBody card={card({ description: null })} preview />); });
    expect(container.querySelector('.cb.tld-desc')).toBeNull();
    expect(container.querySelector('.tld-desc.muted')?.textContent).toBe('No description yet.');
  });
});

describe('a community post section renders its inline markup', () => {
  /*
   * RitualBody gets the INLINE pass only -- it owns its own block structure (a post's guided
   * sections), and re-splitting those underneath it would restyle every existing community post.
   * So this asserts links and bold inside a section value, and deliberately does NOT expect
   * `.cb-p` or a `<ul>`: their absence here is the design, not a gap.
   */
  it('turns a URL into a link and `**` into bold inside a section value', async () => {
    const body = [
      '🧩 Steal This Prompt · Week 4',
      '',
      'My best prompt: Read **before** Monday, see https://colaberry.com/x',
    ].join('\n');
    await act(async () => {
      root.render(<RitualBody body={body} classes={{ sec: 'ct-sec', label: 'ct-seclab', value: 'ct-secval' }} />);
    });
    const val = container.querySelector('.ct-secval') as HTMLElement;
    expect(val.querySelector('strong')?.textContent).toBe('before');
    const link = val.querySelector('a.cb-link') as HTMLAnchorElement;
    expect(link.getAttribute('href')).toBe('https://colaberry.com/x');
    expect(link.getAttribute('rel')).toBe('noopener noreferrer');
    // The author's own text is still all there around the markup.
    expect(val.textContent).toContain('Read before Monday, see');
  });

  it('leaves a section with no markup as a single text node -- the common case is unchanged', async () => {
    await act(async () => {
      root.render(<RitualBody body={'🧩 Skill Drop · Week 2\n\nMy 3 skills: parser, checker, router'} classes={{ sec: 'ct-sec', label: 'ct-seclab', value: 'ct-secval' }} />);
    });
    const val = container.querySelector('.ct-secval') as HTMLElement;
    expect(val.querySelector('a')).toBeNull();
    expect(val.querySelector('strong')).toBeNull();
    expect(val.textContent).toBe('parser, checker, router');
  });
});
