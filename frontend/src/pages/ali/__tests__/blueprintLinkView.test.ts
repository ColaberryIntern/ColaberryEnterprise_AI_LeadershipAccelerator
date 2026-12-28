import { detailsOf, detailsProblem, EMAIL_LINES, fullLink, isBlueprintToken, NAME_NEEDED, sameInputs, SAVE_LINE, untilLabel } from '../blueprintLinkView';

const IN = { perWeek: 60, minutesEach: 45, hourlyRate: 30, recovery: 0.6 };

describe('blueprintLinkView (SC4.4)', () => {
  it('a name goes with an email; neither is required for the link', () => {
    expect(detailsProblem('', '')).toBeNull();
    expect(detailsProblem('Dana', '')).toBeNull();
    expect(detailsProblem('  ', 'dana@example.com')).toBe(NAME_NEEDED);
    expect(detailsProblem('Dana', 'dana@example.com')).toBeNull();
  });

  it('only fields that carry something are sent, trimmed', () => {
    expect(detailsOf('  ', ' ')).toEqual({});
    expect(detailsOf(' Dana ', '')).toEqual({ name: 'Dana' });
    expect(detailsOf('Dana', ' d@x.co ')).toEqual({ name: 'Dana', email: 'd@x.co' });
  });

  it.each(['perWeek', 'minutesEach', 'hourlyRate', 'recovery'] as const)('a change in %s is a change', (k) => {
    expect(sameInputs(IN, { ...IN })).toBe(true);
    expect(sameInputs(IN, { ...IN, [k]: IN[k] + 1 })).toBe(false);
  });

  it('the date is Central, not UTC: 03:00 UTC is still the day before in Texas', () => {
    expect(untilLabel('2027-04-12T03:00:00.000Z')).toBe('April 11, 2027');
    expect(untilLabel('2027-04-12T15:00:00.000Z')).toBe('April 12, 2027');
    expect(untilLabel('not a date')).toBe('');
  });

  it('the full link joins the origin and path without a double slash', () => {
    expect(fullLink('https://enterprise.colaberry.ai/', '/ali/b/x')).toBe('https://enterprise.colaberry.ai/ali/b/x');
  });

  it.each([
    ['tok00000000000000000000000000001', true],
    ['AbC_-0123456789abcdefghijklmnopq', true],
    ['short', false],
    ['tok000000000000000000000000000012', false],
    ['tok0000000000000000000000000/001', false],
    [undefined, false],
  ])('%s is a token: %s', (t, ok) => {
    expect(isBlueprintToken(t)).toBe(ok);
  });

  it('copy follows the card rules: no em dash, never "free", no figures in what the email promises', () => {
    const all = [SAVE_LINE, NAME_NEEDED, ...Object.values(EMAIL_LINES).filter(Boolean)].join(' ');
    expect(all).not.toMatch(/\u2014|\bfree\b|\$|\d/i);
    expect(SAVE_LINE).toContain('nothing else');
  });
});
