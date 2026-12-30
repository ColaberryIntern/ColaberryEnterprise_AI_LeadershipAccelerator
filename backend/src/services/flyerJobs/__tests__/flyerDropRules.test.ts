import {
  DALLAS_BOX, MIN_DROP_SPACING_M, PLACE_TYPE_KEYS, REJECT_MESSAGES, REJECT_REASONS, areaLabel, evaluateDrop, haversineM, insideBox, placeLabel,
} from '../flyerDropRules';

/**
 * FJ1 drop rules. Coordinates are made up (a point in the middle of the box), never a real drop.
 * north(m) moves a point due north by exactly m meters on the same sphere haversineM uses.
 */
const R = 6_371_008.8;
const BASE = { lat: 32.9, lng: -96.8 };
const north = (p: { lat: number; lng: number }, m: number) => ({ lat: p.lat + (m / R) * (180 / Math.PI), lng: p.lng });
const ev = (p: { lat: number; lng: number }, photoRef: string | null = 'flyer/0123456789abcdef0123456789abcdef.jpg') => ({ photoRef, lat: p.lat, lng: p.lng });

describe('haversineM', () => {
  it('is zero for the same point and symmetric', () => {
    expect(haversineM(BASE, BASE)).toBe(0);
    const b = north(BASE, 500);
    expect(haversineM(BASE, b)).toBeCloseTo(haversineM(b, BASE), 9);
  });

  it('measures a due-north offset to the meter', () => {
    expect(haversineM(BASE, north(BASE, 149))).toBeCloseTo(149, 6);
    expect(haversineM(BASE, north(BASE, 151))).toBeCloseTo(151, 6);
  });
});

describe('the greater-Dallas box', () => {
  it('includes every edge and corner', () => {
    for (const lat of [DALLAS_BOX.minLat, DALLAS_BOX.maxLat]) {
      for (const lng of [DALLAS_BOX.minLng, DALLAS_BOX.maxLng]) expect(insideBox({ lat, lng })).toBe(true);
    }
  });

  it.each([
    ['south of the box', DALLAS_BOX.minLat - 0.00001, -96.8],
    ['north of the box', DALLAS_BOX.maxLat + 0.00001, -96.8],
    ['west of the box', 32.9, DALLAS_BOX.minLng - 0.00001],
    ['east of the box', 32.9, DALLAS_BOX.maxLng + 0.00001],
    ['the other hemisphere', -32.9, 96.8],
  ])('rejects a point %s as outside_area', (_label, lat, lng) => {
    expect(insideBox({ lat, lng })).toBe(false);
    expect(evaluateDrop(ev({ lat, lng }), [])).toEqual({ outcome: 'rejected', reason: 'outside_area' });
  });
});

describe('evaluateDrop', () => {
  it('verifies the first drop of a job inside the box with a photo', () => {
    expect(evaluateDrop(ev(BASE), [])).toEqual({ outcome: 'verified' });
  });

  it('rejects 149 m from another verified drop as too_close, and verifies 151 m', () => {
    expect(evaluateDrop(ev(north(BASE, 149)), [BASE])).toEqual({ outcome: 'rejected', reason: 'too_close' });
    expect(evaluateDrop(ev(north(BASE, 151)), [BASE])).toEqual({ outcome: 'verified' });
  });

  it('treats exactly 150 m as far enough ("at least 150 m")', () => {
    expect(MIN_DROP_SPACING_M).toBe(150);
    expect(evaluateDrop(ev(north(BASE, 150.001)), [BASE])).toEqual({ outcome: 'verified' });
  });

  it('checks spacing against EVERY verified drop, not just the first', () => {
    const others = [north(BASE, 5000), north(BASE, 2000), north(BASE, 60)];
    expect(evaluateDrop(ev(BASE), others)).toEqual({ outcome: 'rejected', reason: 'too_close' });
  });

  it('rejects a drop with no photo, or with no GPS, before any position check', () => {
    expect(evaluateDrop(ev(BASE, null), [])).toEqual({ outcome: 'rejected', reason: 'missing_photo' });
    expect(evaluateDrop(ev(BASE, ''), [])).toEqual({ outcome: 'rejected', reason: 'missing_photo' });
    expect(evaluateDrop({ photoRef: 'flyer/x.jpg', lat: null, lng: -96.8 }, [])).toEqual({ outcome: 'rejected', reason: 'missing_gps' });
    expect(evaluateDrop({ photoRef: 'flyer/x.jpg', lat: Number.NaN, lng: -96.8 }, [])).toEqual({ outcome: 'rejected', reason: 'missing_gps' });
  });

  it('is deterministic: the same evidence and points give the same verdict every time', () => {
    const a = evaluateDrop(ev(north(BASE, 149)), [BASE]);
    for (let i = 0; i < 5; i += 1) expect(evaluateDrop(ev(north(BASE, 149)), [BASE])).toEqual(a);
  });

  it('every reject reason has a tasker message with no em dash', () => {
    for (const r of REJECT_REASONS) {
      expect(REJECT_MESSAGES[r]).toBeTruthy();
      expect(REJECT_MESSAGES[r]).not.toMatch(/\u2014/);
    }
  });
});

describe('areaLabel (the write-back to field_lead_sources.area)', () => {
  it('is "<place type> @ <lat>,<lng>" at 5 decimals', () => {
    expect(areaLabel('coffee_shop', { lat: 32.912345678, lng: -96.798765432 })).toBe('coffee shop @ 32.91235,-96.79877');
    expect(areaLabel('apartment_lobby', { lat: 33, lng: -97 })).toBe('apartment lobby @ 33.00000,-97.00000');
  });

  it('labels an unknown key as other and always fits VARCHAR(160)', () => {
    expect(areaLabel('not_a_place', BASE)).toBe('other @ 32.90000,-96.80000');
    for (const k of PLACE_TYPE_KEYS) expect(areaLabel(k, BASE).length).toBeLessThanOrEqual(160);
  });

  it('is the same string for the same input (a repeat write changes nothing)', () => {
    expect(areaLabel('library', BASE)).toBe(areaLabel('library', BASE));
    expect(placeLabel('library')).toBe('Library');
  });
});
