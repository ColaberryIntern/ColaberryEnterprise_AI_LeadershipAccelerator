import { bandFor, sortByBand, MAX_REASONS, type BandInput } from '../govBands';

const base: BandInput = { status: 'completed', verdict: 'pursue', reason: 'Strong match to our AI build work.', quote: 'Build an AI chatbot',
  coveragePct: 72, errorClass: null, hasZip: true };

describe('govBands.bandFor', () => {
  it('pursue -> Recommended with the reason first', () => {
    const r = bandFor(base);
    expect(r.band).toBe('recommended');
    expect(r.label).toBe('Recommended');
    expect(r.reasons[0]).toBe('Strong match to our AI build work.');
    expect(r.reasons).toContain('We cover 72% of the capabilities this bid needs.');
  });
  it('pass -> Pass', () => { expect(bandFor({ ...base, verdict: 'pass' }).band).toBe('pass'); });
  it('inconclusive -> Maybe', () => { expect(bandFor({ ...base, verdict: 'inconclusive' }).band).toBe('maybe'); });
  it('a finished row with no verdict -> Maybe, "not scored"', () => {
    const r = bandFor({ ...base, verdict: null, reason: null, quote: null, coveragePct: null });
    expect(r.band).toBe('maybe');
    expect(r.reasons.join(' ')).toMatch(/Not scored/);
  });
  it('queued or running -> Checking', () => {
    expect(bandFor({ ...base, status: 'queued' }).band).toBe('checking');
    expect(bandFor({ ...base, status: 'running' }).band).toBe('checking');
    expect(bandFor({ ...base, status: null }).band).toBe('checking');
  });
  it('extraction failure says so', () => {
    expect(bandFor({ ...base, status: 'queued', errorClass: 'extraction_failed' }).reasons[0]).toMatch(/Reading the ZIP failed/);
  });
  it('no ZIP wins over everything', () => { expect(bandFor({ ...base, hasZip: false }).band).toBe('no_zip'); });
  it('every band has at least one reason', () => {
    for (const v of ['pursue', 'pass', 'inconclusive', null]) {
      expect(bandFor({ ...base, verdict: v, reason: null, quote: null, coveragePct: null }).reasons.length).toBeGreaterThan(0);
    }
  });
  it('caps reasons and clips long text', () => {
    const r = bandFor({ ...base, reason: 'x'.repeat(2000) });
    expect(r.reasons.length).toBeLessThanOrEqual(MAX_REASONS);
    expect(r.reasons[0].length).toBeLessThanOrEqual(400);
  });
  it('coverage null is left out, not "NaN%"', () => {
    expect(bandFor({ ...base, coveragePct: null }).reasons.join(' ')).not.toMatch(/%/);
  });
});

describe('govBands.sortByBand', () => {
  it('orders by band, then soonest deadline, unknown last, then title', () => {
    const rows = [
      { band: 'pass' as const, daysLeft: 1, title: 'A' },
      { band: 'recommended' as const, daysLeft: null, title: 'B' },
      { band: 'recommended' as const, daysLeft: 3, title: 'C' },
      { band: 'maybe' as const, daysLeft: 2, title: 'D' },
      { band: 'recommended' as const, daysLeft: 3, title: 'A2' },
    ];
    expect(sortByBand(rows).map((r) => r.title)).toEqual(['A2', 'C', 'B', 'D', 'A']);
  });
});
