import {
  canSectionFor,
  fallbackFor,
  fallbackNotice,
  isCacheable,
  meErrorClass,
  parseMeResponse,
  readCachedMe,
  retryDelayMs,
  retryableErrorClass,
  serializeMe,
  shouldRetry,
  EMPTY_SNAPSHOT,
  ME_CACHE_KEY,
  ME_RETRY_DELAYS_MS,
} from '../adminSectionAccess';
import { firstAccessiblePath } from '../../components/Layout/adminNav';

/**
 * The old gate, kept verbatim so the regression is written down rather than
 * remembered: `!meLoaded || sections.includes(section)`. A failed /me set
 * meLoaded true and sections [], which this rule reads as "denied everything".
 */
const oldGate = (meLoaded: boolean, sections: string[], section: string) =>
  !meLoaded || sections.includes(section);

describe('canSectionFor: strict only when the server actually answered', () => {
  it('is permissive while /me is still in flight', () => {
    expect(canSectionFor('loading', [], 'revenue')).toBe(true);
  });

  it('is permissive when /me could not be resolved', () => {
    expect(canSectionFor('failed', [], 'revenue')).toBe(true);
  });

  it('grants exactly what a resolved /me returned', () => {
    expect(canSectionFor('resolved', ['revenue'], 'revenue')).toBe(true);
    expect(canSectionFor('resolved', ['revenue'], 'agents')).toBe(false);
  });

  it('still honours a genuine deny-all answer', () => {
    expect(canSectionFor('resolved', [], 'revenue')).toBe(false);
  });
});

describe('the regression: a failed /me used to mean "you may see nothing"', () => {
  it('the old rule denied every section after a failure', () => {
    expect(oldGate(true, [], 'revenue')).toBe(false);
    expect(oldGate(true, [], 'agents')).toBe(false);
  });

  it('the new rule does not, while still denying a real empty grant', () => {
    expect(canSectionFor('failed', [], 'revenue')).toBe(true);
    expect(canSectionFor('resolved', [], 'revenue')).toBe(false);
  });
});

describe('the ejection it caused, through the real nav module', () => {
  // ProtectedRoute redirects a denied admin to firstAccessiblePath(canSection).
  // With everything denied that falls through its whole preference list to
  // UNIVERSAL_ADMIN_PATHS[0], so a transient 502 parked operators on the
  // password form with an empty sidebar.
  it('the old rule ejected every admin route to change-password', () => {
    expect(firstAccessiblePath((s) => oldGate(true, [], s))).toBe('/admin/change-password');
  });

  it('a failed /me now lands on the dashboard instead', () => {
    const landing = firstAccessiblePath((s) => canSectionFor('failed', [], s));
    expect(landing).toBe('/admin/dashboard');
    expect(landing).not.toBe('/admin/change-password');
  });

  it('a genuine deny-all still lands on change-password', () => {
    expect(firstAccessiblePath((s) => canSectionFor('resolved', [], s))).toBe('/admin/change-password');
  });

  it('a scoped identity still lands on its own first page', () => {
    expect(firstAccessiblePath((s) => canSectionFor('resolved', ['leads'], s))).toBe('/admin/leads');
  });
});

describe('fallbackFor: the shell admits how it got this menu', () => {
  it('says nothing when the server answered', () => {
    expect(fallbackFor('resolved', false)).toBeNull();
    expect(fallbackFor('loading', false)).toBeNull();
  });

  it('names the cache when the menu came from it', () => {
    expect(fallbackFor('resolved', true)).toBe('cached');
  });

  it('names the permissive fallback when nothing answered', () => {
    expect(fallbackFor('failed', false)).toBe('permissive');
  });

  it('gives every fallback a sentence, and none to a confirmed menu', () => {
    expect(fallbackNotice('permissive')).toBeTruthy();
    expect(fallbackNotice('cached')).toBeTruthy();
    expect(fallbackNotice(null)).toBeNull();
  });

  it('the permissive sentence names who really decides', () => {
    expect(fallbackNotice('permissive')).toMatch(/server still decides/i);
  });
});

describe('parseMeResponse: a trust boundary', () => {
  it('reads a well-formed payload', () => {
    expect(parseMeResponse({
      sections: ['a', 'b'], mgmt_role: 'ops', user: { role: 'admin' }, has_portal_account: true,
    })).toEqual({ sections: ['a', 'b'], mgmtRole: 'ops', adminRole: 'admin', hasPortalAccount: true });
  });

  it('turns junk into an empty snapshot rather than throwing', () => {
    expect(parseMeResponse(null)).toEqual(EMPTY_SNAPSHOT);
    expect(parseMeResponse('nope')).toEqual(EMPTY_SNAPSHOT);
    expect(parseMeResponse(42)).toEqual(EMPTY_SNAPSHOT);
  });

  it('drops non-string sections so .includes cannot misfire downstream', () => {
    expect(parseMeResponse({ sections: ['a', 7, null, 'b'] }).sections).toEqual(['a', 'b']);
    expect(parseMeResponse({ sections: 'revenue' }).sections).toEqual([]);
  });

  it('requires has_portal_account to be true, not merely truthy', () => {
    expect(parseMeResponse({ has_portal_account: 1 }).hasPortalAccount).toBe(false);
    expect(parseMeResponse({ has_portal_account: true }).hasPortalAccount).toBe(true);
  });
});

describe('the cached menu', () => {
  const snap = { sections: ['revenue'], mgmtRole: null, adminRole: 'admin', hasPortalAccount: false };

  it('round-trips', () => {
    expect(readCachedMe(serializeMe(snap))).toEqual(snap);
  });

  it('refuses anything it cannot fully trust', () => {
    expect(readCachedMe(null)).toBeNull();
    expect(readCachedMe('')).toBeNull();
    expect(readCachedMe('{nope')).toBeNull();
    expect(readCachedMe('[]')).toBeNull();
    expect(readCachedMe('{"adminRole":"admin"}')).toBeNull();
  });

  it('refuses an empty cached grant, which would be the original bug again', () => {
    expect(readCachedMe('{"sections":[]}')).toBeNull();
    expect(isCacheable(EMPTY_SNAPSHOT)).toBe(false);
    expect(isCacheable(snap)).toBe(true);
  });

  it('uses a namespaced, versioned key', () => {
    expect(ME_CACHE_KEY).toMatch(/^admin\..*\.v\d+$/);
  });
});

describe('retry policy', () => {
  it('is bounded, as CLAUDE.md requires', () => {
    expect(shouldRetry(0)).toBe(true);
    expect(shouldRetry(ME_RETRY_DELAYS_MS.length - 1)).toBe(true);
    expect(shouldRetry(ME_RETRY_DELAYS_MS.length)).toBe(false);
    expect(shouldRetry(-1)).toBe(false);
  });

  it('backs off between attempts', () => {
    expect(retryDelayMs(1)).toBeGreaterThan(retryDelayMs(0));
    expect(retryDelayMs(99)).toBe(0);
  });

  it('classifies failures with a stable error_class', () => {
    expect(meErrorClass(new Error('me_http_500'))).toBe('UpstreamUnavailable');
    expect(meErrorClass(new Error('me_http_502'))).toBe('UpstreamUnavailable');
    expect(meErrorClass(new Error('me_http_401'))).toBe('AuthError');
    expect(meErrorClass(new Error('me_http_403'))).toBe('AuthError');
    expect(meErrorClass(new Error('me_http_429'))).toBe('RateLimitError');
    expect(meErrorClass(new Error('me_http_400'))).toBe('ContractViolation');
    expect(meErrorClass(new TypeError('Failed to fetch'))).toBe('NetworkError');
    expect(meErrorClass('boom')).toBe('NetworkError');
  });

  it('retries a blip but never a refusal', () => {
    expect(retryableErrorClass('NetworkError')).toBe(true);
    expect(retryableErrorClass('UpstreamUnavailable')).toBe(true);
    expect(retryableErrorClass('RateLimitError')).toBe(true);
    expect(retryableErrorClass('AuthError')).toBe(false);
    expect(retryableErrorClass('ContractViolation')).toBe(false);
  });
});
