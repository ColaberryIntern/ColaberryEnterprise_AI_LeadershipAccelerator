/**
 * Aleem's principle 3 (2026-12-04): never blocking. Every guidance surface on the campus can be put away, and a timed message never
 * vanishes from under a hand.
 *  - the cheer toast: a close button; its clock stops while hovered or focused and resumes on leave;
 *  - the idle tour offer: "Remind me later" puts it away (3 days), and the snooze is recorded (offer_snoozed);
 *  - the Explorer's Today card: × puts the explainer away and leaves the slim Today row, so Today itself is never lost;
 *  - the Me panel traps Tab, so it says so (aria-modal="true").
 */
import React from 'react';
import fs from 'fs';
import path from 'path';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';
import { MemoryRouter } from 'react-router-dom';

const tracked: { event: string; fields: Record<string, unknown> }[] = [];
jest.mock('../campusGuidance', () => {
  const actual = jest.requireActual('../campusGuidance');
  return { ...actual, trackGuidance: (event: string, fields: Record<string, unknown>) => { tracked.push({ event, fields }); } };
});
jest.mock('../events/EventSignup', () => ({ useCampusEvents: () => null }));
// eslint-disable-next-line import/first
import CampusCheer from '../CampusCheer';
// eslint-disable-next-line import/first
import { cheer } from '../campusCheerBus';
// eslint-disable-next-line import/first
import { TourOffer, OFFER_GUIDE_ID } from '../home/NextSteps';
// eslint-disable-next-line import/first
import { TodayCard } from '../home/TodayCard';
// eslint-disable-next-line import/first
import { CAMPUS_BUILDINGS } from '../campusMap';
// eslint-disable-next-line import/first
import { guidanceKey } from '../campusGuidance';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;
beforeEach(() => {
  tracked.length = 0;
  window.localStorage.clear();
  window.sessionStorage.clear();
  container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container);
});
afterEach(() => { act(() => root.unmount()); container.remove(); jest.useRealTimers(); });
const q = (s: string) => container.querySelector(s) as HTMLElement | null;
const render = (el: React.ReactElement) => act(() => { root.render(<MemoryRouter>{el}</MemoryRouter>); });

describe('the cheer toast', () => {
  it('can be closed, and the next cheer in the queue follows', () => {
    jest.useFakeTimers();
    render(<CampusCheer />);
    act(() => { cheer({ title: 'First', ms: 5000 }); cheer({ title: 'Second', ms: 5000 }); });
    expect(q('[data-testid="cm-cheer"]')!.textContent).toContain('First');
    const x = q('[data-testid="cm-cheer-close"]')!;
    expect(x.getAttribute('aria-label')).toBe('Close this message');
    act(() => { x.click(); });
    expect(q('[data-testid="cm-cheer"]')!.textContent).not.toContain('First');
    act(() => { jest.advanceTimersByTime(400); });
    expect(q('[data-testid="cm-cheer"]')!.textContent).toContain('Second');
  });

  it('stops its clock while the pointer is on it and resumes with the time it had left', () => {
    jest.useFakeTimers();
    render(<CampusCheer />);
    act(() => { cheer({ title: 'Walk on', ms: 3000, action: { label: 'Walk there', run: () => undefined } }); });
    const box = q('[data-testid="cm-cheer"]')!;
    act(() => { jest.advanceTimersByTime(1000); });
    act(() => { box.dispatchEvent(new MouseEvent('mouseover', { bubbles: true, relatedTarget: document.body })); });
    act(() => { jest.advanceTimersByTime(10000); });
    expect(box.textContent).toContain('Walk on'); // paused: still there long after its 3 s
    act(() => { box.dispatchEvent(new MouseEvent('mouseout', { bubbles: true, relatedTarget: document.body })); });
    act(() => { jest.advanceTimersByTime(1500); });
    expect(box.textContent).toContain('Walk on'); // about 2 s were left
    act(() => { jest.advanceTimersByTime(800); });
    expect(box.textContent).not.toContain('Walk on');
  });

  it('stops its clock while the keyboard is on it', () => {
    jest.useFakeTimers();
    render(<CampusCheer />);
    act(() => { cheer({ title: 'Keyboard', ms: 2000 }); });
    act(() => { q('[data-testid="cm-cheer-close"]')!.focus(); });
    act(() => { jest.advanceTimersByTime(8000); });
    expect(q('[data-testid="cm-cheer"]')!.textContent).toContain('Keyboard');
  });
});

describe('the idle tour offer', () => {
  const stops = [{ buildingId: 'tower' }, { buildingId: 'studio' }, { buildingId: 'commons' }] as never;
  const offer = () => <TourOffer audience="explorer" stops={stops} buildings={[...CAMPUS_BUILDINGS]} workplaceNames={false} running={null} paused={null} toured={false} onStart={() => undefined} />;

  it('records that it was shown, and "Remind me later" puts it away and records the snooze', () => {
    render(offer());
    expect(q('[data-testid="cm-cc-tour"]')).not.toBeNull();
    expect(tracked.map((t) => t.event)).toContain('offer_shown');
    act(() => { q('[data-testid="cm-cc-tour-later"]')!.click(); });
    expect(q('[data-testid="cm-cc-tour"]')).toBeNull();
    expect(tracked.find((t) => t.event === 'offer_snoozed')!.fields).toEqual({ surface: 'tour_offer', tour: 'explorer' });
    const until = JSON.parse(window.localStorage.getItem(guidanceKey(OFFER_GUIDE_ID)) as string).until as number;
    expect(until - Date.now()).toBeGreaterThan(2.9 * 86400000);
    expect(until - Date.now()).toBeLessThanOrEqual(3 * 86400000);
  });

  it('a snoozed offer stays put away on the next visit, and is not counted as shown', () => {
    window.localStorage.setItem(guidanceKey(OFFER_GUIDE_ID), JSON.stringify({ until: Date.now() + 86400000 }));
    render(offer());
    expect(q('[data-testid="cm-cc-tour"]')).toBeNull();
    expect(tracked.map((t) => t.event)).not.toContain('offer_shown');
  });

  it('an expired snooze brings the offer back', () => {
    window.localStorage.setItem(guidanceKey(OFFER_GUIDE_ID), JSON.stringify({ until: Date.now() - 1000 }));
    render(offer());
    expect(q('[data-testid="cm-cc-tour"]')).not.toBeNull();
  });
});

describe('the Explorer Today card', () => {
  it('the × puts the explainer away and leaves the slim Today row, so Today is never lost', () => {
    render(<TodayCard audience="explorer" stops={null} desks={[]} now={new Date()} />);
    expect(q('[data-testid="cm-today-card"]')).not.toBeNull();
    const x = q('[data-testid="cm-today-card-guide-hide"]')!;
    expect(x.getAttribute('aria-label')).toBe("Don't show the Today card again");
    act(() => { x.click(); });
    expect(q('[data-testid="cm-today-card"]')).toBeNull();
    expect(q('[data-testid="cm-today-row"]')!.getAttribute('href')).toBe('/portal/today?stay=1');
    expect(tracked.find((t) => t.event === 'guidance_dismissed')!.fields).toEqual({ surface: 'today_card' });
  });
});

describe('dialogs say what they do', () => {
  const src = (p: string) => fs.readFileSync(path.join(__dirname, p), 'utf8');
  it('the Me panel traps Tab, so it is announced as modal', () => {
    const me = src('../home/CampusMePanel.tsx');
    expect(me).toContain('trapTab');
    expect(me).toContain('aria-modal="true"');
  });
  it('the Cory input has a name and the thread is announced', () => {
    const rail = src('../../portal/workspace/MentorRail.tsx');
    expect(rail).toMatch(/aria-label="Message Cory, your mentor"/);
    expect(rail).toMatch(/className="rt-thread" role="log" aria-live="polite"/);
  });
});

describe('the cheer: pointer and keyboard hold the clock independently', () => {
  it('the pointer leaving does not restart the clock while the keyboard is still on the cheer', () => {
    jest.useFakeTimers();
    render(<CampusCheer />);
    act(() => { cheer({ title: 'Both', ms: 2000, action: { label: 'Walk there', run: () => undefined } }); });
    const box = q('[data-testid="cm-cheer"]')!;
    act(() => { q('[data-testid="cm-cheer-action"]')!.focus(); });
    act(() => { box.dispatchEvent(new MouseEvent('mouseover', { bubbles: true, relatedTarget: document.body })); });
    act(() => { box.dispatchEvent(new MouseEvent('mouseout', { bubbles: true, relatedTarget: document.body })); });
    act(() => { jest.advanceTimersByTime(8000); });
    expect(box.textContent).toContain('Both'); // focus still holds it
    act(() => { (document.activeElement as HTMLElement).blur(); });
    act(() => { jest.advanceTimersByTime(2500); });
    expect(box.textContent).not.toContain('Both'); // released by both: it goes
  });
});
