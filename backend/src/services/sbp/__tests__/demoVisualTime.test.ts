/**
 * The one time parser the demo uses, and the two ways its predecessor was quietly wrong.
 *
 * ## Why this exists
 *
 * `instantOf` decides whether a work item can be placed on a timeline. It used to be
 * `Date.parse`, which never refuses anything it can guess at, and guessed twice:
 *
 *   1. **A yearless string became 2001.** `Date.parse('Nov 22, 1:20 PM')` returns a real number
 *      in the year 2001, so the rules accepted the rows route, the engine drew lanes 25 years
 *      before the demo's own `now`, and the axis spanned a quarter of a century with every lane
 *      crushed into a pixel at the left edge. Nothing failed. The picture was simply wrong.
 *   2. **A zoneless time was read as LOCAL.** The engine runs in the viewer's browser, so the
 *      same demo placed the same bar differently for a client in Denver and one in Berlin, and
 *      these tests would have passed or failed with the machine's `TZ`.
 *
 * Both are invisible in a green suite that only asserts "a timeline appeared", which is why the
 * assertions below are on the NUMBER, not on the presence of one.
 *
 * The `TZ` guard at the bottom is the test for defect 2: it cannot be written as a value
 * comparison, because the whole point is that no value changes.
 */
import { instantOf, anchorOf } from '../demoVisual/specReaders';

/** The spec's own day, as `visualPlan` derives it from the latest event or `generated_at`. */
const ANCHOR = { year: 2026, month: 10, day: 25 };
const utc = (y: number, mo: number, d: number, h = 0, mi = 0): number => Date.UTC(y, mo, d, h, mi);

describe('an ISO instant is read exactly, and a zone is honored', () => {
  it('reads a UTC instant', () => {
    expect(instantOf('2026-11-25T13:20:00Z')).toBe(utc(2026, 10, 25, 13, 20));
  });

  it('reads the form `toISOString()` actually writes, milliseconds and all', () => {
    /*
     * Every `occurred_at` a generator produces comes from `toISOString()`, which ALWAYS writes a
     * fraction. The first version of this parser had no place for one, so every event time was
     * unplaceable: the timeline drew its lanes and not one mark on them, and the whole suite
     * stayed green because every fixture had been typed by hand without milliseconds. Found by
     * rendering the page and counting the marks.
     */
    expect(instantOf('2026-01-05T12:00:00.000Z')).toBe(Date.UTC(2026, 0, 5, 12, 0, 0));
    expect(instantOf(new Date(Date.UTC(2026, 0, 5, 12, 0, 0, 456)).toISOString()))
      .toBe(Date.UTC(2026, 0, 5, 12, 0, 0, 456));
    // And without a zone, where this parser does the arithmetic itself.
    expect(instantOf('2026-01-05T12:00:00.456')).toBe(Date.UTC(2026, 0, 5, 12, 0, 0, 456));
  });

  it('reads an offset instant as the moment it names, not as the wall clock', () => {
    // 07:34 at -06:00 is 13:34 UTC. The generated specs carry offsets, so this is not academic.
    expect(instantOf('2026-11-25T07:34:00-06:00')).toBe(utc(2026, 10, 25, 13, 34));
  });

  it('reads a date with no time at midnight UTC', () => {
    expect(instantOf('2026-11-25')).toBe(utc(2026, 10, 25));
  });

  it('reads a zoneless timestamp as UTC, so every viewer sees one demo', () => {
    expect(instantOf('2026-11-25 13:20')).toBe(utc(2026, 10, 25, 13, 20));
  });
});

describe('a display string is read against the spec\'s own day', () => {
  it('places a full display datetime', () => {
    expect(instantOf('Nov 25, 2026, 1:20 PM')).toBe(utc(2026, 10, 25, 13, 20));
  });

  it('NEVER lands in 2001: a yearless string takes the anchor\'s year', () => {
    // The regression, named by its value. `Date.parse` returns 2001 for this string.
    const ms = instantOf('Nov 22, 1:20 PM', ANCHOR);
    expect(ms).toBe(utc(2026, 10, 22, 13, 20));
    expect(new Date(ms!).getUTCFullYear()).toBe(2026);
  });

  it('places a bare clock on the anchor\'s day, which is what makes a shift a lane', () => {
    // `"8:30 AM CST"` to `"2:30 PM CST"` is the commonest shape a work item has, and it was
    // unplaceable before the anchor. The trailing zone word is ignored: a demo has one clock.
    expect(instantOf('8:30 AM CST', ANCHOR)).toBe(utc(2026, 10, 25, 8, 30));
    expect(instantOf('2:30 PM CST', ANCHOR)).toBe(utc(2026, 10, 25, 14, 30));
  });

  it('reads midnight and noon the way a reader does, not twelve hours out', () => {
    expect(instantOf('12:00 AM', ANCHOR)).toBe(utc(2026, 10, 25, 0, 0));
    expect(instantOf('12:30 PM', ANCHOR)).toBe(utc(2026, 10, 25, 12, 30));
  });

  it('reads a 24-hour clock with no meridiem', () => {
    expect(instantOf('14:05', ANCHOR)).toBe(utc(2026, 10, 25, 14, 5));
  });

  it('takes the written year over the anchor, so the anchor cannot overrule the spec', () => {
    expect(instantOf('Nov 22, 2024, 1:20 PM', ANCHOR)).toBe(utc(2024, 10, 22, 13, 20));
  });

  it('accepts the long month name and a date with no time', () => {
    expect(instantOf('November 25, 2026')).toBe(utc(2026, 10, 25));
    expect(instantOf('Nov 25', ANCHOR)).toBe(utc(2026, 10, 25));
  });
});

describe('it refuses rather than inventing a day', () => {
  it('refuses a yearless date when the spec supplies no anchor', () => {
    // Placing this would mean inventing a year. Refusing keeps the table, which is readable.
    expect(instantOf('Nov 22, 1:20 PM')).toBeNull();
    expect(instantOf('8:30 AM')).toBeNull();
  });

  it('refuses text, empty values and non-strings', () => {
    for (const v of ['', '   ', 'Sample status', 'North room', 'open', null, undefined, 42, {}]) {
      expect({ v, ms: instantOf(v as unknown) }).toEqual({ v, ms: null });
    }
  });

  it('refuses a month that is not one, and a day that cannot be one', () => {
    expect(instantOf('Riverside 2', ANCHOR)).toBeNull();
    expect(instantOf('Nov 41, 2026')).toBeNull();
  });

  it('refuses an impossible clock instead of rolling it over', () => {
    // 13 PM is not 1 AM the next day; it is a spec with a mistake in it.
    expect(instantOf('13:20 PM', ANCHOR)).toBeNull();
    expect(instantOf('0:20 AM', ANCHOR)).toBeNull();
  });
});

describe('the anchor comes from an instant the spec already carries', () => {
  it('reads the day out of an ISO instant, in UTC', () => {
    expect(anchorOf('2026-11-25T23:30:00Z')).toEqual(ANCHOR);
  });

  it('is null for a display string, which is why visualPlan falls back to generated_at', () => {
    expect(anchorOf('Nov 25, 9:10 AM')).toBeNull();
    expect(anchorOf(null)).toBeNull();
  });
});

describe('the answer does not depend on the machine it runs on', () => {
  /*
   * The test for defect 2, written the only way that holds.
   *
   * The first shape of this test set `process.env.TZ` to UTC, Denver and Berlin and asserted the
   * three runs agreed. Under jest they always agree, because the worker does not honor a
   * mid-process TZ change: the test passed while proving nothing, which is the failure mode it
   * was written to catch. A control assertion found that out before it shipped.
   *
   * So the claim is made against the VALUE instead. A parser that read a zoneless string as
   * local time would return the local reading, and on any machine that is not on UTC that is a
   * different number from the one asserted here. The second half says so out loud, and is inert
   * on a UTC machine rather than pretending to be a check there.
   */
  const ZONELESS = '2026-11-25 13:20';
  const asUtc = Date.UTC(2026, 10, 25, 13, 20);

  it('reads a zoneless string as the moment UTC names, whatever the host clock is set to', () => {
    expect(instantOf(ZONELESS)).toBe(asUtc);
    expect(instantOf('8:30 AM CST', ANCHOR)).toBe(Date.UTC(2026, 10, 25, 8, 30));
  });

  it('parts company with Date.parse wherever the two could differ', () => {
    const offsetMinutes = new Date(asUtc).getTimezoneOffset();
    if (offsetMinutes === 0) {
      // Stated rather than skipped: on a UTC host the two parsers cannot be told apart, and a
      // test that claimed otherwise here would be claiming to measure something it cannot.
      expect(Date.parse(ZONELESS)).toBe(asUtc);
      return;
    }
    expect(Date.parse(ZONELESS)).not.toBe(asUtc);
    expect(instantOf(ZONELESS)).toBe(asUtc);
  });
});
