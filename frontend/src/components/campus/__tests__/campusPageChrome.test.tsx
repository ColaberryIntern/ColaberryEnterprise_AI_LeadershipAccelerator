/**
 * C11b campus chrome on a building's page: the dark page bar (trail with building color, Step outside / Where to / Next), the
 * first-visit hint (dismissed once), the left column's rooms of this building, and the right rail's campus sections (who is
 * here, today's plan, help desk) from real campus data only; nothing at all when the campus is off.
 */
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';
import { MemoryRouter } from 'react-router-dom';

let mockFlag = true;
jest.mock('../campusApi', () => ({
  fetchCampusFlags: () => Promise.resolve({ campus: mockFlag }), CAMPUS_FLAGS_TIMEOUT_MS: 10000,
  fetchCampusPresence: () => Promise.resolve({ commons: { count: 2, people: [{ enrollment_id: 'e1', display_name: 'Avery Stone', avatar_url: null, rung_name: 'AI Aware I' }, { anonymous: true }] } }),
  postCampusHere: () => Promise.resolve(), isReadOnlySession: () => false,
  fetchLook: () => Promise.resolve({ points: 0, rung_name: 'AI Aware I', equipped: {}, catalog: [] }),
}));
jest.mock('../campusPeopleApi', () => ({
  fetchStaffDesks: () => Promise.resolve([{ id: 'reese', name: 'Reese', title: 'Mentor', building: 'commons', ai: true, on_duty: true, enrollment_id: null, opens: null, prompts: [] }]),
  fetchConversationsQuiet: () => Promise.resolve([]), postWave: () => Promise.resolve({ sent: true, reason: 'sent' }),
}));
jest.mock('../useCampusView', () => {
  const actual = jest.requireActual('../useCampusView');
  return { ...actual, useCampusView: () => actual.campusViewFor('member', { isStaff: false, hasFullAccess: true, isExplorer: false }) };
});

// eslint-disable-next-line import/first
import { CampusProvider } from '../CampusContext';
// eslint-disable-next-line import/first
import CampusBanner from '../CampusBanner';
import CampusLocationBar, { COACH_KEY, COACH_DELAY_MS } from '../CampusLocationBar';
// eslint-disable-next-line import/first
import CampusNav from '../CampusNav';
// eslint-disable-next-line import/first
import CampusRail from '../CampusRail';
// eslint-disable-next-line import/first
import { CAMPUS_SETTINGS_KEY } from '../campusSettings';
// eslint-disable-next-line import/first
import { ParticipantAuthProvider } from '../../../contexts/ParticipantAuthContext';
// eslint-disable-next-line import/first
import { PARTICIPANT_TOKEN_KEY } from '../../../utils/participantToken';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
jest.setTimeout(15000);

let container: HTMLDivElement;
let root: Root;
const flush = async () => { for (let i = 0; i < 8; i += 1) await act(async () => { await Promise.resolve(); }); };
const q = (s: string) => container.querySelector(s);

async function mount(path: string, next: React.ReactNode = null): Promise<void> {
  window.localStorage.setItem(CAMPUS_SETTINGS_KEY, JSON.stringify({ nav: 'campus', workplaceNames: false, motion: 'on' }));
  window.localStorage.setItem(PARTICIPANT_TOKEN_KEY, 'h.eyJlbWFpbCI6ImxlYXJuZXJAZXhhbXBsZS5jb20ifQ.s'); // gitleaks:allow (fake, unsigned)
  container = document.createElement('div');
  document.body.appendChild(container);
  await act(async () => {
    root = createRoot(container);
    root.render(<MemoryRouter initialEntries={[path]}><ParticipantAuthProvider><CampusProvider>
      <CampusLocationBar next={next} /><CampusBanner /><CampusNav active={path} /><CampusRail />
    </CampusProvider></ParticipantAuthProvider></MemoryRouter>);
  });
  await flush();
}
beforeEach(() => { mockFlag = true; });
afterEach(() => { act(() => root.unmount()); container.remove(); window.localStorage.clear(); });

describe('the location bar and its coach mark (C16, round 3 2.4)', () => {
  it('is the light location bar: Campus map, the trail with the building color, Step outside, Where to; no Next button, no second avatar', async () => {
    await mount('/portal/rooms');
    const bar = q('[data-testid="cm-locbar"]')!;
    expect(bar.querySelector('[data-testid="cm-locbar-map"]')!.textContent).toContain('Campus map');
    expect(q('.cm-lb-crumbs .cm-crumb-b.cm-b-commons')).not.toBeNull();
    expect(q('.cm-lb-crumbs .cm-crumb-home')).not.toBeNull();
    expect(bar.querySelector('[data-testid="cm-step-out"]')).not.toBeNull();
    expect(bar.querySelector('[data-testid="cm-whereto"]')).not.toBeNull();
    // Ali 2026-12-03: one picture of you per page. The header avatar opens the Me panel; the bar carries none.
    expect(bar.querySelector('[data-testid="cm-banner-me"]')).toBeNull();
    expect(bar.querySelector('img')).toBeNull();
    expect(q('[data-testid="cm-next"]')).toBeNull();
    expect(q('[data-testid="cm-page-hint"]')).toBeNull(); // replaced by the coach mark
  });

  it('Ali 2026-10-24: the page\'s sticky next task rides IN the bar, in the middle column, in place of the trail; the actions stay', async () => {
    const next = <div className="te-condensed" data-testid="page-next"><span className="te-cmini-tx"><span className="lab">Your next step</span><span className="val">Watch the agents lesson</span></span><button type="button">Open</button></div>;
    await mount('/portal/classroom', next);
    const bar = q('[data-testid="cm-locbar"]')!;
    const slot = bar.querySelector('[data-testid="cm-lb-next"]')!;
    expect(slot).not.toBeNull();
    expect(slot.getAttribute('aria-label')).toBe('Your next step');
    expect(slot.querySelector('[data-testid="page-next"]')!.textContent).toContain('Watch the agents lesson');
    expect(bar.querySelector('[data-testid="cm-trail"]')).toBeNull(); // the trail steps aside while you are scrolled down
    // the map pill (left, over the left nav) and Step outside / Where to / you (right) never move
    expect(bar.firstElementChild!.getAttribute('data-testid')).toBe('cm-locbar-map');
    expect(bar.children[1]).toBe(slot);
    expect(bar.querySelector('[data-testid="cm-step-out"]')).not.toBeNull();
    expect(bar.querySelector('[data-testid="cm-whereto"]')).not.toBeNull();
  });

  it('with no next task (top of the page, or a page without one) the trail is back', async () => {
    await mount('/portal/classroom');
    expect(q('[data-testid="cm-lb-next"]')).toBeNull();
    expect(q('[data-testid="cm-trail"]')).not.toBeNull();
  });

  it('the coach mark shows once per session, 800 ms after the first page, and not again', async () => {
    window.sessionStorage.removeItem(COACH_KEY);
    await mount('/portal/rooms');
    expect(q('[data-testid="cm-coach"]')).toBeNull();
    await act(async () => { await new Promise((r) => setTimeout(r, COACH_DELAY_MS + 100)); });
    expect(q('[data-testid="cm-coach"]')!.textContent).toContain('Step outside');
    expect(window.sessionStorage.getItem(COACH_KEY)).toBe('1');
    act(() => root.unmount()); container.remove();
    await mount('/portal/library');
    await act(async () => { await new Promise((r) => setTimeout(r, COACH_DELAY_MS + 100)); });
    expect(q('[data-testid="cm-coach"]')).toBeNull();
    window.sessionStorage.removeItem(COACH_KEY);
  });
});

describe('the left column', () => {
  it('lists the rooms of the building you are in, the current one marked', async () => {
    await mount('/portal/rooms');
    const side = q('[data-testid="cm-page-side"]')!;
    expect(side.textContent).toContain('In Meeting Rooms');
    expect(side.querySelector('[aria-current="page"]')!.getAttribute('href')).toBe('/portal/rooms');
  });
  it('on a page outside any building, no rooms section', async () => {
    await mount('/portal/settings');
    expect(q('[data-testid="cm-page-side"]')).toBeNull();
  });
});

describe('the right rail', () => {
  it('who is here (named people and the staff desk), and the help desk, from campus data', async () => {
    await mount('/portal/rooms');
    const rail = q('[data-testid="cm-page-rail"]')!;
    expect(rail.textContent).toContain('Here now · 3'); // C16: two people and the staff desk
    expect(rail.textContent).toContain('Avery');
    expect(rail.textContent).toContain('Reese');
    expect(rail.textContent).toContain('Help desk');
    expect(rail.textContent).not.toContain('anonymous');
  });
  it('nothing at all when the campus is off', async () => {
    mockFlag = false;
    await mount('/portal/rooms');
    expect(q('[data-testid="cm-page-rail"]')).toBeNull();
  });
});
