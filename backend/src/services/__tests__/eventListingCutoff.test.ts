import { SEND_DAY_CLOSES_HOUR_CT, centralHourOn, earliestListableEventStart } from '../eventListingCutoff';
import { SEND_WINDOW_END_HOUR } from '../maya/outboundPacing';
import { renderLiveEvents, renderWeekAhead, type UpcomingEvent } from '../openHouseBrain';

/**
 * Ali, 2026-12-22: the overnight digest listed that morning's 10:00 AM session, and every one of the
 * 160 drafts advertised something over by noon. An event is listed only if it starts after the
 * compose day's send window closes.
 */

// 03:09 CST, Tuesday 2026-12-22: when the real drafts were composed.
const COMPOSED = new Date('2026-12-22T09:09:00Z');
const ev = (title: string, iso: string): UpcomingEvent => ({ title, starts_at: new Date(iso), description: null });
const TUE_10AM = ev('AI Internship Presentation Event', '2026-12-22T16:00:00Z');
const WED_10AM = ev('AI Strategy And Collaboration Session', '2026-12-23T16:00:00Z');
const FRI_9AM = ev('AI Friday Trends, Tools And Practical Insights', '2026-12-25T15:00:00Z');

it('the cutoff is 7 PM Central on the compose day, the hour the send window closes', () => {
  expect(SEND_DAY_CLOSES_HOUR_CT).toBe(SEND_WINDOW_END_HOUR);
  expect(earliestListableEventStart(COMPOSED).toISOString()).toBe('2026-12-23T01:00:00.000Z');
});

it("never earlier than now: composed after the window closed, it is now", () => {
  const late = new Date('2026-12-23T03:00:00Z'); // 21:00 CST
  expect(earliestListableEventStart(late)).toEqual(late);
});

it('is right on both DST transition days', () => {
  expect(centralHourOn(new Date('2026-03-08T12:00:00Z'), 19).toISOString()).toBe('2026-03-09T00:00:00.000Z'); // CDT
  expect(centralHourOn(new Date('2026-11-01T12:00:00Z'), 19).toISOString()).toBe('2026-11-02T01:00:00.000Z'); // CST
});

describe('the real 22 December digest', () => {
  it("plan your week leaves out the session that is over by noon and keeps the rest of the week", () => {
    const r = renderWeekAhead([TUE_10AM, WED_10AM, FRI_9AM], 'https://enterprise.colaberry.ai/portal/today', COMPOSED);
    expect(r.block).not.toContain('AI Internship Presentation Event');
    expect(r.block).toContain('AI Strategy And Collaboration Session');
    expect(r.block).toContain('AI Friday Trends');
  });

  it('live events do the same', () => {
    const r = renderLiveEvents([TUE_10AM, WED_10AM], COMPOSED);
    expect(r.block).not.toContain('AI Internship Presentation Event');
    expect(r.block).toContain('AI Strategy And Collaboration Session');
  });

  it("boundary: an event exactly at 7 PM is out, one at 7:30 PM the same evening is in", () => {
    const at7 = ev('Evening at seven', '2026-12-23T01:00:00Z');
    const at730 = ev('Evening at seven thirty', '2026-12-23T01:30:00Z');
    const r = renderLiveEvents([at7, at730], COMPOSED);
    expect(r.block).not.toContain('Evening at seven,');
    expect(r.block).toContain('Evening at seven thirty');
  });
});
