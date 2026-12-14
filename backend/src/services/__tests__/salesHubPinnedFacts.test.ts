jest.mock('../openHouseEventService', () => ({ getCurrentOpenHouseEvent: jest.fn() }));
// eslint-disable-next-line import/first
import { buildPinnedFacts, getPinnedFacts, openHouseSentence } from '../salesHubPinnedFacts';
// eslint-disable-next-line import/first
import type { OpenHouseEventInfo } from '../openHouseEventService';

const DEC_17: OpenHouseEventInfo = {
  announced: true,
  event_id: '2004289832844',
  date_label: 'Thu, Dec 17, 2026',
  time_label: '6:30 PM CT',
  is_online: true,
  rsvp_url: 'https://www.eventbrite.com/e/x-tickets-2004289832844',
};

describe('salesHubPinnedFacts', () => {
  beforeEach(() => jest.spyOn(console, 'warn').mockImplementation(() => undefined));
  afterEach(() => jest.restoreAllMocks());

  // happy path: the live event's date reaches the facts
  it('states the live Open House date, time and RSVP link', () => {
    const facts = buildPinnedFacts(DEC_17);
    expect(facts).toContain('Next Open House: Thu, Dec 17, 2026, 6:30 PM CT, live online');
    expect(facts).toContain('Register: https://www.eventbrite.com/e/x-tickets-2004289832844.');
  });

  // the regression this module exists for: no hard-coded past dates or fixed-cohort claims
  it('carries no fixed cohort dates, seat cap or old enrollment URL', () => {
    const facts = buildPinnedFacts(DEC_17);
    for (const stale of ['July 16', 'July 23', 'kickoff', '40 seats', 'early October', 'training.colaberry.com', 'AI Systems Architect']) {
      expect(facts).not.toContain(stale);
    }
    expect(facts).toContain('first Monday of the following month');
    expect(facts).toContain('enterprise.colaberry.ai');
  });

  it('never uses the word free (outbound-copy rule)', () => {
    expect(buildPinnedFacts(DEC_17)).not.toMatch(/\bfree\b/i);
    expect(buildPinnedFacts(null)).not.toMatch(/\bfree\b/i);
  });

  // boundary: no event, or an announced event with no date, never yields a date
  it.each([
    ['null', null],
    ['not announced', { announced: false }],
    ['announced without a date', { announced: true, event_id: 'x' }],
  ])('says the date is not announced when the event is %s', (_label, event) => {
    const s = openHouseSentence(event as OpenHouseEventInfo | null);
    expect(s).toContain('not announced yet');
    expect(s).not.toMatch(/\d{4}/);
  });

  it('omits time and link when the event lacks them', () => {
    const s = openHouseSentence({ announced: true, date_label: 'Thu, Jan 21, 2027' });
    expect(s).toContain('Next Open House: Thu, Jan 21, 2027, live,');
    expect(s).not.toContain('Register:');
  });

  // failure path: CCPP down
  it('falls back to "not announced" when the event read throws', async () => {
    const facts = await getPinnedFacts(() => Promise.reject(new Error('ECONNREFUSED')), 50);
    expect(facts).toContain('not announced yet');
    expect(console.warn).toHaveBeenCalledWith(expect.stringContaining('open_house_read_failed'));
  });

  // failure path: CCPP hangs; a rep's live call is not held past the timeout
  it('falls back when the event read exceeds the timeout', async () => {
    const started = Date.now();
    const facts = await getPinnedFacts(() => new Promise<OpenHouseEventInfo>(() => undefined), 30);
    expect(Date.now() - started).toBeLessThan(1000);
    expect(facts).toContain('not announced yet');
    expect(console.warn).toHaveBeenCalledWith(expect.stringContaining('TimeoutError'));
  });

  // idempotency: same input, same facts
  it('is deterministic for the same event', async () => {
    const a = await getPinnedFacts(() => Promise.resolve(DEC_17), 50);
    const b = await getPinnedFacts(() => Promise.resolve(DEC_17), 50);
    expect(a).toBe(b);
    expect(a).toBe(buildPinnedFacts(DEC_17));
  });
});
