/**
 * Aleem's principle 5 (2026-12-04): the tour is measurable. The tour hook records started / resumed / replayed (with where it was
 * started from), paused (with the stop), dismissed and finished, carrying the tour and its length once the world model registers
 * them; "taken" follows the learner to a new device (the server's finished tours count, a server miss never un-takes one); and a
 * linked tour says whether it came from Maya's chat or from Today.
 */
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';

const tracked: { event: string; fields: Record<string, unknown> }[] = [];
jest.mock('../campusGuidance', () => ({
  trackGuidance: (event: string, fields: Record<string, unknown>) => { tracked.push({ event, fields }); },
}));
let mockFinished: string[] = [];
jest.mock('../campusTourProgress', () => {
  const actual = jest.requireActual('../campusTourProgress');
  return { ...actual, fetchFinishedTours: () => Promise.resolve(mockFinished) };
});
// eslint-disable-next-line import/first
import { useCampusTour, setTourMeta } from '../useCampusTour';
// eslint-disable-next-line import/first
import type { CampusTourState } from '../useCampusTour';
// eslint-disable-next-line import/first
import { isToured } from '../campusTourProgress';
// eslint-disable-next-line import/first
import { useTourLinkHost, TODAY_TOUR_PATH, TOUR_PATH } from '../tourLink';
// eslint-disable-next-line import/first
import type { TourLinkSource } from '../tourLink';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let container: HTMLDivElement;
let root: Root;
let tour: CampusTourState;
function Harness(): null { tour = useCampusTour(() => undefined); return null; }
beforeEach(() => {
  tracked.length = 0; mockFinished = [];
  window.localStorage.clear(); window.sessionStorage.clear();
  setTourMeta({ tour: 'explorer', total: 6 });
  container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container);
});
afterEach(() => { act(() => root.unmount()); container.remove(); setTourMeta(null); window.history.replaceState(null, '', '/'); });
const mount = async () => { await act(async () => { root.render(<Harness />); }); };
const last = () => tracked[tracked.length - 1];

it('a first start is tour_started with where it came from; a start after finishing is tour_replayed', async () => {
  await mount();
  act(() => tour.startTour('side_panel'));
  expect(last()).toEqual({ event: 'tour_started', fields: { surface: 'tour', tour: 'explorer', total: 6, source: 'side_panel' } });
  act(() => tour.finishTour());
  expect(last()).toEqual({ event: 'tour_finished', fields: { surface: 'tour', tour: 'explorer', total: 6, stop: 6 } });
  act(() => tour.startTour('rail'));
  expect(last().event).toBe('tour_replayed');
  expect(last().fields.source).toBe('rail');
});

it('leaving mid-tour is tour_paused at the stop on screen; Resume is tour_resumed at that stop', async () => {
  await mount();
  act(() => tour.startTour('gate'));
  act(() => tour.setTourIndex(2));
  act(() => tour.endTour());
  expect(last()).toEqual({ event: 'tour_paused', fields: { surface: 'tour', tour: 'explorer', total: 6, stop: 3 } });
  act(() => tour.resumeTour(2, 'side_panel'));
  expect(last()).toEqual({ event: 'tour_resumed', fields: { surface: 'tour', tour: 'explorer', total: 6, stop: 3, source: 'side_panel' } });
});

it('× on a paused tour is tour_dismissed with the stop it was left on', async () => {
  await mount();
  act(() => tour.startTour());
  act(() => tour.setTourIndex(1));
  act(() => tour.endTour());
  act(() => tour.dismissTour());
  expect(last()).toEqual({ event: 'tour_dismissed', fields: { surface: 'tour', tour: 'explorer', total: 6, stop: 2 } });
});

it('closing with no tour on screen records nothing (no phantom pause)', async () => {
  await mount();
  act(() => tour.endTour());
  expect(tracked).toEqual([]);
});

it('the server’s finished tours are read on mount', async () => {
  mockFinished = ['explorer'];
  await mount();
  expect(tour.serverToured).toEqual(['explorer']);
});

it('taken = this browser or the server, for this audience only; a server miss never un-takes a tour', () => {
  expect(isToured(false, ['explorer'], 'explorer')).toBe(true);
  expect(isToured(false, ['member'], 'explorer')).toBe(false);
  expect(isToured(true, [], 'explorer')).toBe(true);
  expect(isToured(false, ['explorer'], null)).toBe(false);
});

describe('the tour link says where it came from', () => {
  let started: TourLinkSource[] = [];
  function Host({ ready }: { ready: boolean }): null { useTourLinkHost(ready, true, (s) => { started.push(s); }); return null; }
  beforeEach(() => { started = []; });

  it('Today’s link starts it as today_page, only once the gate is down, and cleans the URL', () => {
    window.history.replaceState(null, '', TODAY_TOUR_PATH);
    act(() => { root.render(<Host ready={false} />); });
    expect(started).toEqual([]); // the daily gate is up: wait
    act(() => { root.render(<Host ready />); });
    expect(started).toEqual(['today_page']);
    expect(window.location.search).toBe('');
  });

  it('a bare tour link (Maya’s chat) is deep_link', () => {
    window.history.replaceState(null, '', TOUR_PATH);
    act(() => { root.render(<Host ready />); });
    expect(started).toEqual(['deep_link']);
  });

  it('an unknown src reads as deep_link', () => {
    window.history.replaceState(null, '', `${TOUR_PATH}&src=evil`);
    act(() => { root.render(<Host ready />); });
    expect(started).toEqual(['deep_link']);
  });
});

it('a start on a new device, where only the server has the tour finished, is tour_replayed, not a first start', async () => {
  mockFinished = ['explorer'];
  await mount();
  act(() => tour.startTour('side_panel'));
  expect(last().event).toBe('tour_replayed');
});
