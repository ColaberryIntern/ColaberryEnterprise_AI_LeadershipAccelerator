import { MIN_SPAN_KM, layoutPins, osmLink, viewFor } from '../pinLayout';

/** FJ1 pin view math. Made-up points inside the box. */
const BOX = { minLat: 32.55, maxLat: 33.4, minLng: -97.55, maxLng: -96.4 };
const pin = (id: string, lat: number, lng: number) => ({ id, label: id, lat, lng });

describe('pinLayout', () => {
  it('links each pin to OpenStreetMap at 5 decimals, zoom 17, as a plain URL', () => {
    expect(osmLink(32.9123456, -96.7654321)).toBe('https://www.openstreetmap.org/?mlat=32.91235&mlon=-96.76543#map=17/32.91235/-96.76543');
  });

  it('with no pins, draws the whole box and no pins', () => {
    const l = layoutPins([], BOX);
    expect(l.view).toEqual(BOX);
    expect(l.pins).toEqual([]);
    expect(l.height).toBeGreaterThan(0);
  });

  it('fits the pins with padding and at least MIN_SPAN_KM, every pin inside the drawing', () => {
    const pins = [pin('1', 32.9, -96.8), pin('2', 32.905, -96.79), pin('3', 32.91, -96.81)];
    const l = layoutPins(pins, BOX, 600);
    expect(l.width * l.kmPerPx).toBeGreaterThanOrEqual(MIN_SPAN_KM - 1e-9);
    for (const p of l.pins) {
      expect(p.x).toBeGreaterThan(0); expect(p.x).toBeLessThan(600);
      expect(p.y).toBeGreaterThan(0); expect(p.y).toBeLessThan(l.height);
    }
    // North is up: the most northern pin has the smallest y.
    const north = l.pins.find((p) => p.id === '3')!;
    expect(Math.min(...l.pins.map((p) => p.y))).toBe(north.y);
  });

  it('a single pin sits in the middle; the view never leaves the box', () => {
    const one = layoutPins([pin('1', 33.0, -96.9)], BOX, 400);
    expect(one.pins[0].x).toBeCloseTo(200, 6);
    expect(one.pins[0].y).toBeCloseTo(one.height / 2, 6);
    const edge = viewFor([pin('e', 33.4, -96.4)], BOX);
    expect(edge.maxLat).toBeLessThanOrEqual(BOX.maxLat);
    expect(edge.maxLng).toBeLessThanOrEqual(BOX.maxLng);
  });

  it('leaves off a point outside the box instead of breaking the drawing', () => {
    expect(layoutPins([pin('out', 29.7, -95.3), pin('in', 32.9, -96.8)], BOX).pins.map((p) => p.id)).toEqual(['in']);
  });
});
