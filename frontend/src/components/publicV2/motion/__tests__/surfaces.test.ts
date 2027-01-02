/**
 * surfaces(): the port of tools/build.py surfaces() hands out lp-sf--* in Aleem's order.
 * The fixture is build.py's own output on the same body (captured by running the Python).
 */
import fixture from '../__fixtures__/surfacesBuildPy.json';
import { SURFACES, surfaceClasses, surfaces } from '../surfaces';

describe('surfaces (tools/build.py)', () => {
  it('uses build.py SURFACES in the same order', () => {
    expect([...SURFACES]).toEqual(fixture.SURFACES);
  });

  it('matches build.py output byte for byte', () => {
    expect(surfaces(fixture.body)).toBe(fixture.out);
  });

  it('is idempotent: a second pass changes nothing (every section now has its own surface)', () => {
    const once = surfaces(fixture.body);
    expect(surfaces(once)).toBe(once);
  });

  it('boundary: empty input and markup without sections pass through', () => {
    expect(surfaces('')).toBe('');
    expect(surfaces('<div>no sections</div>')).toBe('<div>no sections</div>');
  });

  it('wraps after five: the sixth plain section takes dots again', () => {
    const body = Array.from({ length: 6 }, (_, i) => `<section class="b-section"><p>${i}</p></section>`).join('');
    const got = surfaces(body).match(/lp-sf--\w+/g);
    expect(got).toEqual(['lp-sf--dots', 'lp-sf--berries', 'lp-sf--grid', 'lp-sf--floor', 'lp-sf--rings', 'lp-sf--dots']);
  });
});

describe('surfaceClasses (the same rule for JSX pages)', () => {
  it('gives the same classes as build.py for the fixture sections', () => {
    const got = surfaceClasses([
      { className: 'b-section lp-hero', id: 'top' },
      { className: 'b-section' },
      { className: 'b-section b-section--alt' },
      { className: 'b-section', holdsStickyColumn: true },
      { className: 'b-section b-section--alt' },
      { className: 'b-section lp-island', hasDataTheme: true },
      { className: 'b-section' },
      { className: 'b-section lp-sf--none' },
      { className: 'b-section', id: 'start' },
      { className: 'b-section' },
      { className: 'b-section b-section--alt' },
      { className: 'b-section', holdsStickyColumn: true },
      { className: 'other' },
    ]);
    const expected = Array.from(fixture.out.matchAll(/<section class="([^"]*)"/g), (m) => m[1]);
    expect(got).toEqual(expected);
  });

  it('boundary: an empty page', () => {
    expect(surfaceClasses([])).toEqual([]);
  });
});
