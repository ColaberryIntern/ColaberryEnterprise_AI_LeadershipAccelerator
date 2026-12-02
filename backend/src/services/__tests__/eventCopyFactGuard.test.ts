/**
 * RND-9: the fact guard for AI-written Open House emails. The fixtures are the real production failure:
 * notes said December 3, the AI wrote December 1, and signed off as "The Colaberry Enterprise AI team".
 */
import { datesIn, inventedDates, hasTeamSignoff, eventCopyFactProblems } from '../eventCopyFactGuard';

const NOTES = 'OPEN HOUSE FOLLOW-UP. The Colaberry Open House was on Thursday, November 19.\nThe next Open House: Thursday, December 3 at 6:30 PM CST.';
const BAD_BODY = '<p>Hi Pierre,</p><p>We\'d love for you to catch up on what you missed. Our next Open House is scheduled for December 1, 2026, and you can register here.</p><p>Best regards,<br>The Colaberry Enterprise AI team</p>';
const GOOD_BODY = '<p>Hi Pierre,</p><p>The next Open House is Thursday, December 3 at 6:30 PM CST. You can save your spot here.</p><p>Best regards,</p>';

describe('datesIn', () => {
  it('reads named, abbreviated, ordinal and numeric dates', () => {
    expect([...datesIn('December 1, Dec. 3rd, Nov 19th and 12/7')].sort()).toEqual(['11-19', '12-1', '12-3', '12-7']);
  });
  it('ignores times, years and non-dates', () => {
    expect(datesIn('6:30 PM CST in 2026, may we help? 1 of 5').size).toBe(0);
  });
  it('reads dates inside HTML', () => {
    expect([...datesIn('<p>on <b>December</b> 3</p>')]).toEqual(['12-3']);
  });
});

describe('inventedDates', () => {
  it('flags the production bug: December 1 when the notes say December 3', () => {
    expect(inventedDates(BAD_BODY, [NOTES])).toEqual(['December 1']);
  });
  it('passes a draft that only states dates from the facts', () => {
    expect(inventedDates(GOOD_BODY, [NOTES])).toEqual([]);
  });
  it('allows a date that appears in any fact (e.g. a content piece event)', () => {
    expect(inventedDates('The AI Internship Presentation Event on December 1 at 10:00 AM CT', [NOTES, 'Events: AI Internship Presentation, December 1, 10:00 AM CT'])).toEqual([]);
  });
  it('treats no facts as allowing no dates', () => {
    expect(inventedDates('See you on December 3', [])).toEqual(['December 3']);
  });
});

describe('hasTeamSignoff', () => {
  it('flags the production sign-off', () => {
    expect(hasTeamSignoff(BAD_BODY)).toBe(true);
    expect(hasTeamSignoff('<p>Warm regards,</p><p>Colaberry Enterprise AI team</p>')).toBe(true);
  });
  it('flags it even when a signature and footer follow (how production stores the body)', () => {
    expect(hasTeamSignoff(BAD_BODY + '<p>Maya at Colaberry</p><p>Director of Admissions</p><p>Colaberry Inc., 200 Chisholm Place</p><p>Not relevant? Unsubscribe</p>')).toBe(true);
  });
  it('does not flag a plain closing, or "team" earlier in the email', () => {
    expect(hasTeamSignoff(GOOD_BODY)).toBe(false);
    expect(hasTeamSignoff('<p>The Colaberry team walked through the program live.</p>' + '<p>' + 'More details follow. '.repeat(20) + '</p><p>Best,</p>')).toBe(false);
  });
});

describe('eventCopyFactProblems', () => {
  it('returns both problems for the production email', () => {
    const p = eventCopyFactProblems({ subject: 'Thank You for Your Interest in Our Open House', body: BAD_BODY }, [NOTES]);
    expect(p).toHaveLength(2);
    expect(p[0]).toMatch(/December 1/);
    expect(p[1]).toMatch(/team/);
  });
  it('checks the subject too', () => {
    expect(eventCopyFactProblems({ subject: 'See you December 1', body: GOOD_BODY }, [NOTES])[0]).toMatch(/December 1/);
  });
  it('returns nothing for a clean draft', () => {
    expect(eventCopyFactProblems({ subject: 'Join us at the next Open House', body: GOOD_BODY }, [NOTES])).toEqual([]);
  });
});
