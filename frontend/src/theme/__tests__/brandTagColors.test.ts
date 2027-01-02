import { brandTagColors, contrastRatio } from '../brandTagColors';

describe('brandTagColors', () => {
  it('colors Colaberry Enterprise in its berry blue', () => {
    expect(brandTagColors('enterprise')).toEqual({ background: '#EAF2F6', color: '#2E6A86', borderColor: '#2E6A86' });
  });

  it('colors Colaberry Training in its cherry red, with a darker cherry for readable text', () => {
    expect(brandTagColors('training')).toEqual({ background: '#FFF0F1', color: '#C20E1E', borderColor: '#FB2832' });
  });

  it.each(['enterprise', 'training', 'cpn', 'ai-flotation', 'refactored'])(
    'the %s tag text passes WCAG AA for small text',
    (key) => {
      const c = brandTagColors(key)!;
      expect(contrastRatio(c.color, c.background)).toBeGreaterThanOrEqual(4.5);
    },
  );

  it('falls back to the theme text color when the accent is too light to read', () => {
    // AI Flotation's accent #BA430E on its soft fill #FBE4D5 is under 4.5:1.
    expect(contrastRatio('#BA430E', '#FBE4D5')).toBeLessThan(4.5);
    expect(brandTagColors('ai-flotation')!.color).toBe('#1A1917');
  });

  it('returns null for no key or an unknown key, so the caller stays neutral', () => {
    expect(brandTagColors(null)).toBeNull();
    expect(brandTagColors(undefined)).toBeNull();
    expect(brandTagColors('split-the-work')).toBeNull();
  });

  it('computes known contrast ratios', () => {
    expect(contrastRatio('#000000', '#FFFFFF')).toBeCloseTo(21, 0);
    expect(contrastRatio('#FFFFFF', '#FFFFFF')).toBeCloseTo(1, 5);
  });
});
