/**
 * Aleem's principles 1 and 4 (2026-12-04): show, don't tell; reusable pieces.
 *  - A tour stop that talks about a real control points at it: the Schedule stop (member and Explorer) carries spotlight
 *    'today-button', and the top bar rings the Today button (cm-spotlight) while that stop is up; no other stop does.
 *  - The ring is still, not pulsing, under reduced motion (the campus's own flag and the system's).
 *  - Clicking the Today button is recorded (today_button_clicked), so "did they find it" is a number, not a guess.
 *  - The building card's demo / preview notes come from the tour's own table (one wording, never two).
 */
import React from 'react';
import fs from 'fs';
import path from 'path';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';
import { MemoryRouter } from 'react-router-dom';

const tracked: { event: string; fields: Record<string, unknown> }[] = [];
jest.mock('../campusGuidance', () => ({ trackGuidance: (event: string, fields: Record<string, unknown>) => { tracked.push({ event, fields }); } }));
jest.mock('../../../pages/portal/community/NotificationBell', () => ({ __esModule: true, default: () => null }));
jest.mock('../home/AccountChip', () => ({ __esModule: true, default: () => null }));
// eslint-disable-next-line import/first
import CampusTopBar from '../home/CampusTopBar';
// eslint-disable-next-line import/first
import { tourFor } from '../tourSteps';
// eslint-disable-next-line import/first
import { campusViewFor, PREVIEW_SIGNALS } from '../useCampusView';
// eslint-disable-next-line import/first
import type { CampusAudience } from '../campusMap';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let container: HTMLDivElement;
let root: Root;
beforeEach(() => { tracked.length = 0; container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container); });
afterEach(() => { act(() => root.unmount()); container.remove(); });
const q = (s: string) => container.querySelector(s) as HTMLElement | null;
const bar = (spotlightToday?: boolean) => act(() => {
  root.render(<MemoryRouter><CampusTopBar audience="explorer" online={null} points={null} rung={null} streak={null} initials="AM" spotlightToday={spotlightToday}
    onList={() => undefined} onFind={() => undefined} onMe={() => undefined} /></MemoryRouter>);
});
const tour = (a: CampusAudience) => { const v = campusViewFor(a, PREVIEW_SIGNALS[a]); return tourFor(a, v.buildings, v.accessOf, false)!; };

describe('which stops point at a control', () => {
  it.each(['member', 'explorer'] as const)('%s: only the Schedule stop spotlights the Today button, and its tip names it', (a) => {
    const lit = tour(a).stops.filter((s) => s.spotlight);
    expect(lit.map((s) => [s.buildingId, s.spotlight])).toEqual([['tower', 'today-button']]);
    expect(lit[0].tip).toMatch(/Today button at the top/);
  });
  it('the partner tour points at nothing (its Today button is not part of its story)', () => {
    expect(tour('business').stops.some((s) => s.spotlight)).toBe(false);
  });
});

describe('the Today button', () => {
  it('is ringed only while a stop points at it', () => {
    bar(true);
    expect(q('[data-testid="cm-topbar-today"]')!.classList.contains('cm-spotlight')).toBe(true);
    bar(false);
    expect(q('[data-testid="cm-topbar-today"]')!.classList.contains('cm-spotlight')).toBe(false);
    bar(undefined);
    expect(q('[data-testid="cm-topbar-today"]')!.classList.contains('cm-spotlight')).toBe(false);
  });
  it('records a click', () => {
    bar();
    act(() => { q('[data-testid="cm-topbar-today"]')!.click(); });
    expect(tracked).toEqual([{ event: 'today_button_clicked', fields: { surface: 'today_button' } }]);
  });
});

describe('source rules', () => {
  const src = (p: string) => fs.readFileSync(path.join(__dirname, p), 'utf8');
  it('the ring stops pulsing under reduced motion, by both switches', () => {
    const css = src('../campusHome.css');
    expect(css).toMatch(/\.is-reduced \.cm-spotlight\{animation:none\}/);
    expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\)\{\.cm-spotlight\{animation:none\}\}/);
  });
  it('the home rings it from the stop on screen, not a fixed index', () => {
    expect(src('../../../pages/portal/campus/CampusHomePage.tsx')).toContain("tour.stops[touring]?.spotlight === 'today-button'");
  });
  it('the building card reads its demo / preview notes from the tour table', () => {
    const card = src('../BuildingCard.tsx');
    expect(card).toContain("import { STATE_NOTE } from './tourSteps'");
    expect(card).not.toContain('Running and saving work is for members');
  });
});
