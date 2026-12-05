/**
 * C7 tours: member 10 (C77: from the Schedule), Explorer 3 (C53, C77: from the Schedule; C91: cut from 8), business 6, staff none; every stop is a building on that audience's own campus; Explorer
 * states come from the pages' own signals; the copy invents nothing and never says "free".
 */
import { tourFor, STATE_NOTE, explorerFinishLine, buildingLine } from '../tourSteps';
import { campusViewFor } from '../useCampusView';
import type { CampusAudience } from '../campusMap';

const view = (audience: CampusAudience, s = { isStaff: false, hasFullAccess: true, isExplorer: audience === 'explorer' }) => campusViewFor(audience, s);
const tour = (audience: CampusAudience, workplaceNames = false, s?: Parameters<typeof view>[1]) => {
  const v = view(audience, s);
  return tourFor(audience, v.buildings, v.accessOf, workplaceNames);
};

describe('stop counts per audience', () => {
  it.each([['member', 6], ['explorer', 3], ['business', 6]] as const)('%s has %i stops', (aud, n) => {
    expect(tour(aud)?.stops).toHaveLength(n);
  });
  it('staff has no tour', () => {
    expect(tour('staff')).toBeNull();
  });
  it.each(['member', 'explorer', 'business'] as const)('every %s stop is a building on that campus, in order, no repeats', (aud) => {
    const ids = view(aud).buildings.map((b) => b.id);
    const stops = tour(aud)!.stops.map((s) => s.buildingId);
    expect(stops.every((id) => ids.includes(id))).toBe(true);
    expect(new Set(stops).size).toBe(stops.length);
  });
});

describe('C53 (v13 T5) + C77: every tour starts at the Schedule', () => {
  it('Explorer stop 1 is the Schedule: what is coming up first, then Today (included, no card needed); never "free"', () => {
    const t = tour('explorer')!;
    expect(t.name).toBe('Explorer tour');
    expect(t.stops.map((s) => s.buildingId)).toEqual(['tower', 'commons', 'lecture']);
    expect(t.stops[0]).toMatchObject({ title: 'Start here: what is coming up', state: 'open' });
    expect(t.stops[0].what).toContain('what is coming up');
    expect(t.stops[0].what).toContain('no card needed');
    expect(JSON.stringify(t.stops[0])).not.toMatch(/\bfree\b/i);
  });
  it('C91: the Explorer tour is three stops and its last stop points at Today, where the first lesson is', () => {
    const t = tour('explorer')!;
    const last = t.stops[t.stops.length - 1];
    expect(last.buildingId).toBe('lecture');
    expect(last.tip).toMatch(/^Last stop\./);
    expect(last.tip).toContain('Today');
  });
  it('C91: dropping stops from the tour keeps their building lines (the arrival panel still reads them)', () => {
    for (const id of ['library', 'amphi', 'studio', 'testing', 'gallery'] as const) expect(buildingLine('explorer', id)).toBeTruthy();
  });
  it('C77 + Aleem principle 2: the member tour starts at the Schedule, then the five places used in week one', () => {
    expect(tour('member')!.stops.map((s) => s.buildingId)).toEqual(['tower', 'lecture', 'library', 'studio', 'commons', 'observatory']);
    expect(tour('member')!.stops[0].title).toBe('Start here: your week');
    expect(tour('member')!.name).toBe('What’s in your seat');
  });
  it('the finishing toast names the Explorer when the name is known, and reads without it', () => {
    expect(explorerFinishLine('Ali')).toBe('That’s the campus, Ali. Today is always one tap away: the red 📅 Today button at the top.');
    expect(explorerFinishLine('')).toBe('That’s the campus. Today is always one tap away: the red 📅 Today button at the top.');
  });
});

describe('Explorer states come from the pages, not the copy', () => {
  it('page gate off (production): Preview on the classroom, the rest open (the studio left the tour in C91)', () => {
    const stops = tour('explorer', false, { isStaff: false, hasFullAccess: true, isExplorer: true })!.stops;
    const by = Object.fromEntries(stops.map((s) => [s.buildingId, s]));
    expect(by.lecture.state).toBe('preview');
    expect(by.lecture.note).toBe(STATE_NOTE.preview);
    expect(by.tower.state).toBe('open');
    expect(by.commons.state).toBe('open');
    expect(by.commons.note).toBeNull();
  });
  it('page gate on: every stop carries the note for its own state (open has none)', () => {
    const stops = tour('explorer', false, { isStaff: false, hasFullAccess: false, isExplorer: true })!.stops;
    for (const s of stops) expect(s.note).toBe(s.state === 'open' || s.state === null ? null : STATE_NOTE[s.state]);
  });
  it('member and business stops carry no state', () => {
    expect(tour('member')!.stops.every((s) => s.state === null && s.note === null)).toBe(true);
    expect(tour('business')!.stops.every((s) => s.state === null)).toBe(true);
  });
});

describe('names and copy', () => {
  it('headings use the viewer\'s campus names: Workplace names and the Partner Office', () => {
    expect(tour('member', true)!.stops.find((s) => s.buildingId === 'lecture')!.name).toBe('Training Room');
    expect(tour('business')!.stops.find((s) => s.buildingId === 'career')!.name).toBe('Partner Office');
  });
  it.each(['member', 'explorer', 'business'] as const)('%s copy: what and tip on every stop, never "free", no figures', (aud) => {
    for (const s of tour(aud)!.stops) {
      expect(s.title.length).toBeGreaterThan(3);
      expect(s.what.length).toBeGreaterThan(10);
      expect(s.tip.length).toBeGreaterThan(10);
      const text = [s.title, s.what, s.tip, ...s.can, s.note ?? ''].join(' ');
      expect({ stop: s.buildingId, free: /\bfree\b/i.test(text), digits: /\d/.test(text) }).toEqual({ stop: s.buildingId, free: false, digits: false });
    }
  });
  it('the Game Room (C10 shipped) is not a tour stop any more (principle 2), and its arrival line still names the daily cap', () => {
    expect(tour('member')!.stops.find((s) => s.buildingId === 'arcade')).toBeUndefined();
    expect(buildingLine('member', 'arcade')).toMatch(/fifteen minutes a day/);
  });
});

describe("Aleem's principles 1 and 2 (2026-12-04): show, don't tell; the basics first", () => {
  it.each(['member', 'explorer', 'business'] as const)('every %s stop says what the place is in ONE sentence', (aud) => {
    for (const s of tour(aud)!.stops) {
      // one sentence: a single terminal full stop, at the end (a semicolon may join two clauses)
      expect(s.what.trim()).toMatch(/[.!?]$/);
      expect(s.what.trim().slice(0, -1)).not.toMatch(/[.!?]\s/);
      expect(s.what.length).toBeLessThanOrEqual(120);
    }
  });
  it('the member tour is at most six stops; the rest are found on the way and still explained when you arrive', () => {
    expect(tour('member')!.stops.length).toBeLessThanOrEqual(6);
    for (const id of ['testing', 'gallery', 'career', 'arcade'] as const) expect(buildingLine('member', id)).toBeTruthy();
  });
  it('the member tour ends on a stop that says it is the last', () => {
    const t = tour('member')!;
    expect(t.stops[t.stops.length - 1].tip).toMatch(/^Last stop\./);
  });
});
