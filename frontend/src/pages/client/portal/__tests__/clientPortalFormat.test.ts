/**
 * EP1.2 time rules: an instant is shown in the viewer's zone (with its abbreviation, across a DST change);
 * a due DATE is the same calendar day in every zone.
 */
import { fmtDay, fmtInstant, fmtAgo } from '../clientPortalFormat';
import { screenFor, builtScreens } from '../clientScreens';

describe('EP1.2 client portal formatting', () => {
  it('one instant, three viewers, each in their own zone', () => {
    const at = '2026-12-03T21:00:00.000Z';
    expect(fmtInstant(at, 'America/Chicago')).toBe('Thu, Dec 3, 3:00 PM CST');
    expect(fmtInstant(at, 'America/New_York')).toBe('Thu, Dec 3, 4:00 PM EST');
    expect(fmtInstant(at, 'Asia/Kolkata')).toBe('Fri, Dec 4, 2:30 AM GMT+5:30');
  });

  it('DST: the same 4 PM Chicago wall time either side of the November change', () => {
    expect(fmtInstant('2026-10-29T21:00:00.000Z', 'America/Chicago')).toBe('Thu, Oct 29, 4:00 PM CDT');
    expect(fmtInstant('2026-11-05T22:00:00.000Z', 'America/Chicago')).toBe('Thu, Nov 5, 4:00 PM CST');
  });

  it('a due date never shifts a day, whatever the zone', () => {
    expect(fmtDay('2026-12-04')).toBe('Fri, Dec 4');
    expect(fmtDay('2027-01-01')).toBe('Fri, Jan 1');
  });

  it('activity day words', () => {
    const now = new Date('2026-12-02T18:00:00Z');
    expect(fmtAgo('2026-12-02T15:00:00Z', now, 'America/Chicago')).toBe('Today');
    expect(fmtAgo('2026-12-01T15:00:00Z', now, 'America/Chicago')).toBe('Yesterday');
    expect(fmtAgo('2026-11-20T15:00:00Z', now, 'America/Chicago')).toBe('Nov 20');
  });

  it('screens: unknown or unbuilt segments fall back to Home', () => {
    expect(screenFor(undefined)).toBe('home');
    expect(screenFor('nope')).toBe('home'); // every screen is built now (EP3.2): an unknown one falls back
    expect(screenFor('training')).toBe('training');
    expect(screenFor('billing')).toBe('billing');
    expect(screenFor('../admin')).toBe('home');
    expect(builtScreens().map((s) => s.key)).toEqual(['home', 'project', 'meetings', 'files', 'questions', 'proposal', 'issues', 'billing', 'team', 'training']);
    // EV1.2: the screens follow what the client signed up for; a screen outside the list falls back to Home.
    const guide = ['home', 'builds', 'meetings', 'files', 'questions', 'proposal', 'issues', 'billing', 'team', 'training'];
    const train = ['home', 'meetings', 'proposal', 'issues', 'billing', 'team', 'training'];
    expect(builtScreens(guide).map((s) => s.key)).toEqual(guide);
    expect(builtScreens(train).map((s) => s.key)).toEqual(train);
    expect(screenFor('builds', guide)).toBe('builds');
    expect(screenFor('project', guide)).toBe('home');
    expect(screenFor('builds')).toBe('home'); // the Build set has no builds screen
    expect(screenFor('files', train)).toBe('home');
    expect(builtScreens([]).map((s) => s.key)).toEqual(['home']); // Home is always there
  });
});
