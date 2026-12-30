import { asksHours, daysOut, FULL_HOURS, MIN_DAYS_OUT, MIN_HOURS, scopeFor, widest } from '../assignmentPolicy';

/** JS R2: the job simulation is part of preparing for an interview more than 3 days out, sized by the hours given. */
const NOW = new Date('2026-12-30T16:00:00Z'); // 10:00 AM Central
const at = (iso: string) => new Date(iso);

describe('assignmentPolicy', () => {
  it('pins the thresholds Ali set and the logged assumptions', () => {
    expect([MIN_DAYS_OUT, MIN_HOURS, FULL_HOURS]).toEqual([3, 5, 10]);
  });
  it('counts Central calendar days, so a late-evening interview is not a day further out', () => {
    expect(daysOut(at('2027-01-03T05:30:00Z'), NOW)).toBe(3); // Jan 2, 11:30 PM Central
    expect(daysOut(at('2027-01-03T06:30:00Z'), NOW)).toBe(4); // Jan 3, 12:30 AM Central
    expect(daysOut(at('2026-12-30T23:00:00Z'), NOW)).toBe(0);
  });
  it('asks the hours only for a day-by-day plan more than 3 days out, never for an undated practice interview', () => {
    expect(asksHours('days', at('2027-01-03T18:00:00Z'), NOW)).toBe(true); // 4 days
    expect(asksHours('days', at('2027-01-02T18:00:00Z'), NOW)).toBe(false); // exactly 3
    expect(asksHours('tonight', at('2027-01-10T18:00:00Z'), NOW)).toBe(false);
    expect(asksHours('days', null, NOW)).toBe(false);
  });
  it('none under 5 hours, short for 5-9, full for 10 or more', () => {
    const far = at('2027-01-10T18:00:00Z');
    const p = (h: number | null) => scopeFor({ kind: 'days', prepHours: h, madeAt: NOW }, far);
    expect([p(null), p(0), p(4), p(5), p(9), p(10), p(40)]).toEqual([null, null, null, 'short', 'short', 'full', 'full']);
  });
  it('judges "days out" when the plan was made, not today: a plan made a week ahead keeps its assignment', () => {
    const iv = at('2027-01-06T18:00:00Z');
    expect(scopeFor({ kind: 'days', prepHours: 8, madeAt: at('2026-12-30T16:00:00Z') }, iv)).toBe('short');
    expect(scopeFor({ kind: 'days', prepHours: 8, madeAt: at('2027-01-04T16:00:00Z') }, iv)).toBeNull();
  });
  it('widest: full beats short beats none, in either order', () => {
    expect([widest(null, null), widest('short', null), widest(null, 'short'), widest('short', 'full'), widest('full', 'short')])
      .toEqual([null, 'short', 'short', 'full', 'full']);
  });
});
