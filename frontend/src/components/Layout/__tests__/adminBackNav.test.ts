import { backTitle, canGoBack, BACK_LABEL } from '../adminBackNav';

describe('canGoBack: is there a page of ours to go back to', () => {
  it('yes, once the router has pushed at least one entry', () => {
    expect(canGoBack({ idx: 1 })).toBe(true);
    expect(canGoBack({ idx: 9 })).toBe(true);
  });

  it('no on the first entry, where navigate(-1) would leave the console', () => {
    expect(canGoBack({ idx: 0 })).toBe(false);
  });

  it('no when history.state is not the shape we expect', () => {
    // `history.state` is whatever anyone last wrote there, not a guaranteed
    // React Router object: a plain pushState elsewhere, or a restored session,
    // can leave it null or without idx.
    expect(canGoBack(null)).toBe(false);
    expect(canGoBack(undefined)).toBe(false);
    expect(canGoBack({})).toBe(false);
    expect(canGoBack({ key: 'abc' })).toBe(false);
    expect(canGoBack('idx')).toBe(false);
    expect(canGoBack(7)).toBe(false);
  });

  it('no for a value that is numeric-looking but not a usable index', () => {
    expect(canGoBack({ idx: '3' })).toBe(false);
    expect(canGoBack({ idx: NaN })).toBe(false);
    expect(canGoBack({ idx: Infinity })).toBe(false);
    expect(canGoBack({ idx: -1 })).toBe(false);
  });
});

describe('backTitle: the control says which state it is in', () => {
  it('reads differently when there is nowhere to go', () => {
    expect(backTitle(true)).not.toBe(backTitle(false));
  });

  it('explains the unavailable case rather than going silent', () => {
    expect(backTitle(false)).toMatch(/no previous page/i);
  });

  it('always has an accessible name to offer', () => {
    expect(backTitle(true).length).toBeGreaterThan(0);
    expect(backTitle(false).length).toBeGreaterThan(0);
    expect(BACK_LABEL).toBe('Back');
  });
});
