/**
 * offerClaimKeys — the half of C0.7 phase 4 a build can actually enforce.
 *
 * THE LOAD-BEARING TEST IS THE FIRST ONE. `OFFER_CLAIM_KEYS` is a copy of keys that live in the frontend's
 * claims registry, because the backend cannot import across the package boundary. A copy with nothing checking
 * it is exactly the drift the claims registry exists to prevent — the registry's own `pricing.retired.4500`
 * record exists because a withdrawn price survived on a rendered page for a month. So this test PARSES the
 * registry and asserts the list equals what it finds. Retire a claim, add one, or rename one, and this fails
 * until the backend is updated.
 *
 * It parses rather than imports deliberately: importing a `.tsx`-adjacent frontend module into a backend jest
 * run drags in that package's tsconfig and module resolution, and the thing being guarded is the text of the
 * registry, not its runtime value.
 */
import * as fs from 'fs';
import * as path from 'path';
import {
  CLAIMS_REGISTRY_PATH, OFFER_CLAIM_KEYS, OFFER_CLAIM_PREFIX, ServicePricingError,
  normalizeClaimKey, validateOfferClaimKey,
} from '../offerClaimKeys';

const REPO_ROOT = path.resolve(__dirname, '../../../../..');
const REGISTRY = path.join(REPO_ROOT, CLAIMS_REGISTRY_PATH);

/** Every `{ key, verification }` pair in the registry source, in file order. */
function registryClaims(): Array<{ key: string; verification: string }> {
  const src = fs.readFileSync(REGISTRY, 'latin1');
  const out: Array<{ key: string; verification: string }> = [];
  const re = /key:\s*'([^']+)'[\s\S]{0,400}?verification:\s*'([A-Z_]+)'/g;
  let m = re.exec(src);
  while (m !== null) {
    out.push({ key: m[1], verification: m[2] });
    m = re.exec(src);
  }
  return out;
}

describe('the claim keys an offer may name are the registry\'s, not a hand-kept list', () => {
  /** A regex that silently matched nothing would make every assertion below pass vacuously. */
  it('really parsed the registry', () => {
    expect(fs.existsSync(REGISTRY)).toBe(true);
    const claims = registryClaims();
    expect(claims.length).toBeGreaterThan(20);
    expect(claims.filter((c) => c.key.startsWith(OFFER_CLAIM_PREFIX)).length).toBeGreaterThan(5);
    expect(claims.every((c) => c.verification.length > 0)).toBe(true);
  });

  it('equals every publishable pricing claim in the registry, exactly', () => {
    const want = registryClaims()
      .filter((c) => c.key.startsWith(OFFER_CLAIM_PREFIX) && c.verification !== 'DO_NOT_PUBLISH')
      .map((c) => c.key)
      .sort();
    expect([...OFFER_CLAIM_KEYS].sort()).toEqual(want);
  });

  /**
   * The point of the whole module: a withdrawn price must not be nameable. If this list ever contains a
   * DO_NOT_PUBLISH key, an offer can point at a figure the registry says may never be published again.
   */
  it('contains no do-not-publish claim', () => {
    const blocked = new Set(
      registryClaims().filter((c) => c.verification === 'DO_NOT_PUBLISH').map((c) => c.key),
    );
    expect(blocked.size).toBeGreaterThan(0);
    for (const key of OFFER_CLAIM_KEYS) expect(blocked.has(key)).toBe(false);
  });

  it('contains nothing outside the pricing namespace', () => {
    for (const key of OFFER_CLAIM_KEYS) expect(key.startsWith(OFFER_CLAIM_PREFIX)).toBe(true);
  });
});

describe('normalizeClaimKey', () => {
  it('treats absent, empty and whitespace-only as "no claim" rather than a key', () => {
    expect(normalizeClaimKey(null)).toBeNull();
    expect(normalizeClaimKey(undefined)).toBeNull();
    expect(normalizeClaimKey('')).toBeNull();
    expect(normalizeClaimKey('   ')).toBeNull();
  });

  it('trims', () => {
    expect(normalizeClaimKey('  pricing.team  ')).toBe('pricing.team');
  });

  it('refuses a non-string instead of coercing it', () => {
    expect(() => normalizeClaimKey(7777)).toThrow(ServicePricingError);
    expect(() => normalizeClaimKey({})).toThrow(ServicePricingError);
  });
});

describe('validateOfferClaimKey', () => {
  it('accepts a publishable pricing claim', () => {
    expect(validateOfferClaimKey('pricing.aiPilot')).toBe('pricing.aiPilot');
    expect(validateOfferClaimKey('  pricing.team  ')).toBe('pricing.team');
  });

  it('accepts no claim at all', () => {
    expect(validateOfferClaimKey(null)).toBeNull();
    expect(validateOfferClaimKey('')).toBeNull();
  });

  /** A withdrawn price. The registry records that this one survived on a page for a month after withdrawal. */
  it('refuses a do-not-publish claim, and says why', () => {
    expect(() => validateOfferClaimKey('pricing.retired.4500')).toThrow(/do-not-publish|withdrawn/i);
    expect(() => validateOfferClaimKey('pricing.repo.1788')).toThrow(ServicePricingError);
  });

  it('refuses a key that is not in the registry', () => {
    expect(() => validateOfferClaimKey('pricing.pilot')).toThrow(/not a publishable pricing claim/i);
  });

  /** Separate message from "unknown key": naming a company fact is a different mistake from a typo. */
  it('refuses a claim outside the pricing namespace, with its own message', () => {
    expect(() => validateOfferClaimKey('company.name')).toThrow(/must start with "pricing\."/);
  });

  it('is case-sensitive, because the registry keys are', () => {
    expect(() => validateOfferClaimKey('pricing.AIPilot')).toThrow(ServicePricingError);
  });
});
