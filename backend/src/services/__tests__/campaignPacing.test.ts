/**
 * Auto-pacing (2026-12-07). Pins the fix for the first Red Carpet morning, where the last 10
 * emails of the day went out in one pass about a minute apart instead of one per pass.
 */
import { pacedLimit, minutesUntil, REMAINING_STATUSES, SCHEDULER_PASSES_PER_HOUR } from '../campaignPacing';

describe('pacedLimit', () => {
  it('happy path: 15 left with 6h40m in the window sends one per pass', () => {
    expect(pacedLimit({ remainingToday: 15, minutesRemaining: 400, fallback: 10 })).toBe(1);
  });

  it('the 9:45 burst: the 10 rows this pass claimed still count, so it sends 1, not 10', () => {
    // Before the fix the count saw 0 pending (all 10 were already 'processing') and returned 10.
    expect(REMAINING_STATUSES).toEqual(['pending', 'processing']);
    expect(pacedLimit({ remainingToday: 10, minutesRemaining: 375, fallback: 10 })).toBe(1);
  });

  it('a big day still gets more than one per pass when the window needs it', () => {
    // 300 left over 5 hours = 60/hour = 5 per 5-minute pass.
    expect(pacedLimit({ remainingToday: 300, minutesRemaining: 300, fallback: 10 })).toBe(5);
    expect(SCHEDULER_PASSES_PER_HOUR).toBe(12);
  });

  it('boundaries: nothing left, or one hour or less left, falls back to max_leads_per_cycle', () => {
    expect(pacedLimit({ remainingToday: 0, minutesRemaining: 400, fallback: 10 })).toBe(10);
    expect(pacedLimit({ remainingToday: 5, minutesRemaining: 60, fallback: 10 })).toBe(10);
    expect(pacedLimit({ remainingToday: 5, minutesRemaining: 61, fallback: 10 })).toBe(1);
  });

  it('malformed input never returns 0 or NaN', () => {
    expect(pacedLimit({ remainingToday: NaN, minutesRemaining: 400, fallback: 10 })).toBe(10);
    expect(pacedLimit({ remainingToday: 5, minutesRemaining: NaN, fallback: 10 })).toBe(10);
    expect(pacedLimit({ remainingToday: 0, minutesRemaining: 400, fallback: 0 })).toBe(10);
  });

  it('idempotent: the same inputs always give the same limit', () => {
    const a = pacedLimit({ remainingToday: 37, minutesRemaining: 250, fallback: 10 });
    const b = pacedLimit({ remainingToday: 37, minutesRemaining: 250, fallback: 10 });
    expect(a).toBe(b);
  });
});

describe('minutesUntil', () => {
  const at = (h: number, m: number) => new Date(2026, 11, 7, h, m);
  it('counts to the window end, never below zero', () => {
    expect(minutesUntil(at(9, 45), '16:00')).toBe(375);
    expect(minutesUntil(at(16, 30), '16:00')).toBe(0);
  });
  it('a missing or malformed end defaults to 17:00', () => {
    expect(minutesUntil(at(16, 0), '')).toBe(60);
    expect(minutesUntil(at(16, 0), 'x:y')).toBe(60);
  });
});
