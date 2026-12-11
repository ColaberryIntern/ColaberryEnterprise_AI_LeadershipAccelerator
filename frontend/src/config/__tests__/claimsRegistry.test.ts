/**
 * claimsRegistry.test.ts
 *
 * This registry is the mechanism that stops unverified claims and unbuilt
 * capability reaching a customer-facing page, so the tests assert the guarantee
 * itself — not just that the functions run.
 *
 * Covers, per CLAUDE.md's mandatory test types: happy path, failure path,
 * boundary cases, and idempotency.
 */
import {
  CLAIMS,
  getClaim,
  isPublishable,
  isApprovedForRoute,
  publicClaim,
  blockedClaims,
  requiresSampleLabel,
  AI_PILOT_PRICE,
  type Claim,
} from '../claimsRegistry';

describe('claimsRegistry — registry integrity', () => {
  it('has no duplicate keys', () => {
    const keys = CLAIMS.map((c) => c.key);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('gives every claim an owner and a verification date', () => {
    CLAIMS.forEach((c) => {
      expect(c.owner.trim()).not.toHaveLength(0);
      expect(c.lastVerifiedAt).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    });
  });

  it('requires every claim to explain its evidence, including the absence of it', () => {
    CLAIMS.forEach((c) => {
      expect(c.evidenceSource.trim().length).toBeGreaterThan(10);
    });
  });

  it('leaves no publishable route on a blocked claim', () => {
    CLAIMS.filter((c) => c.verification === 'DO_NOT_PUBLISH').forEach((c) => {
      expect(c.approvedRoutes).toHaveLength(0);
    });
  });
});

describe('publicClaim — the publish gate (happy path)', () => {
  it('returns the wording for a verified, live, approved claim', () => {
    expect(publicClaim('anthropic.capability')).toBe('We build on Claude and Claude Code.');
  });

  /**
   * THE GATE, NOT THE COPY.
   *
   * This asserted the literal '$149/month, billed annually' and broke when the wording was
   * shortened to '$149' — while the live page reads "$149 per person, per month, billed
   * annually", verified in a browser. The price never lost its term; the test had simply
   * pinned a marketing string, so it went red for a month and nobody heard, because nothing
   * ran it.
   *
   * What is worth guarding is that a VERIFIED, live, approved claim publishes its wording
   * at all — the failure paths below prove the other direction. Comparing against the
   * registry's own entry keeps that guarantee and cannot be broken by an edit to the copy.
   *
   * The shape check stays deliberately: a pricing claim that published an empty string or
   * lost its currency figure would still be a defect, and that is not a wording preference.
   */
  it('returns live-verified pricing', () => {
    const claim = getClaim('pricing.individual.annual') as Claim;
    expect(publicClaim('pricing.individual.annual')).toBe(claim.publicWording);
    expect(publicClaim('pricing.individual.annual')).toMatch(/\$\d/);
  });
});

describe('publicClaim — the publish gate (failure paths)', () => {
  it('blocks an unverified partner designation', () => {
    expect(publicClaim('anthropic.partner')).toBeNull();
  });

  it('blocks the credential wording the code itself concedes is exam prep', () => {
    expect(publicClaim('credential.cca')).toBeNull();
  });

  it('offers a safe, accurate alternative for that credential', () => {
    expect(publicClaim('credential.cca.safe')).toContain('certification preparation');
  });

  it('blocks track-record figures that are still unevidenced', () => {
    // "5,000+ careers launched" survived measurement badly: CCPP shows 8,588
    // enrolled, 2,844 certified and 691 hired, so the outcome wording overstates
    // by roughly an order of magnitude. Superseded, not repaired.
    expect(publicClaim('trackrecord.careers')).toBeNull();
    expect(publicClaim('trackrecord.wageimpact')).toBeNull();
  });

  it('publishes track-record figures once measured', () => {
    expect(publicClaim('trackrecord.students')).toContain('students');
    expect(publicClaim('trackrecord.certified')).toMatch(/certified/i);
    // Earliest class StartDate 2012-04-07, enrolments in every year since.
    expect(publicClaim('trackrecord.since2012')).toContain('2012');
  });

  /**
   * The invariant behind the rounded wording, asserted rather than assumed.
   *
   * The published figures were rounded on 2026-08-15 ("8k+ data students",
   * "2,500+ certified"). Rounding is only safe in one direction: DOWN. A claim
   * that rounds up stops being verified the moment it is printed, because the
   * evidence no longer covers it. These numbers are checked against the CCPP
   * query results they came from, so someone who later "tidies" 2,500+ up to
   * 3,000+ fails here instead of shipping it.
   */
  it('never rounds a verified figure UP past the evidence', () => {
    const CCPP = { students: 8588, certified: 2844 }; // read-only query 2026-08-13

    const leadingNumber = (s: string | null): number => {
      const m = (s ?? '').match(/([\d][\d,]*)\s*k?/i);
      if (!m) return NaN;
      const n = Number(m[1].replace(/,/g, ''));
      return /\dk/i.test(s ?? '') ? n * 1000 : n;
    };

    expect(leadingNumber(publicClaim('trackrecord.students'))).toBeLessThanOrEqual(CCPP.students);
    expect(leadingNumber(publicClaim('trackrecord.certified'))).toBeLessThanOrEqual(CCPP.certified);
  });

  /**
   * The hires figure is the ONE claim on this site that exceeds its database
   * number, and it must stay flagged as such. 691 is traceable in CCPP; Ali
   * attests to ~300 further unreported hires and approved 1,000+ on 2026-08-15.
   * That is a real basis, but it is not a query anyone can re-run, so it carries
   * OWNER_ATTESTED rather than VERIFIED. If someone later relabels it VERIFIED,
   * this fails — which is the whole point.
   */
  it('marks the hires figure as owner-attested, not query-verified', () => {
    const hired = getClaim('trackrecord.hired');
    expect(hired?.verification).toBe('OWNER_ATTESTED');
    expect(publicClaim('trackrecord.hired')).toContain('1,000+');
    // The evidence note must still name the traceable floor, so the gap is legible.
    expect(hired?.evidenceSource).toContain('691');
  });

  it('publishes owner-attested claims, but keeps the status distinguishable', () => {
    // Publishable, because the owner is an accountable source...
    expect(publicClaim('trackrecord.hired')).not.toBeNull();
    // ...but never silently reclassified as VERIFIED.
    expect(getClaim('trackrecord.hired')?.verification).not.toBe('VERIFIED');
  });

  it('states a counting method rather than an unqualified total', () => {
    // The defect in the old claim was not the number, it was that "careers
    // launched" named no method. Each replacement says what it counts.
    expect(publicClaim('trackrecord.students')).toMatch(/students/i);
    expect(publicClaim('trackrecord.certified')).toMatch(/certified/i);
  });

  it('blocks the retired $4,500 price', () => {
    expect(publicClaim('pricing.retired.4500')).toBeNull();
  });

  it("blocks the repo's $1,788 price, which is not on the live site", () => {
    expect(publicClaim('pricing.repo.1788')).toBeNull();
  });

  it('blocks fabricated case studies, testimonials and third-party brands', () => {
    expect(publicClaim('casestudy.fabricated')).toBeNull();
    expect(publicClaim('testimonial.undisclosed')).toBeNull();
    expect(publicClaim('thirdparty.networks')).toBeNull();
  });

  it('returns null for an unknown key rather than throwing', () => {
    expect(publicClaim('does.not.exist')).toBeNull();
  });
});

describe('the capability gate is independent of the verification gate', () => {
  it('blocks a TRUE claim about an UNBUILT surface', () => {
    const claim = getClaim('surface.fourview.console') as Claim;
    // the sentence is accurate about the intended product...
    expect(claim.verification).toBe('VERIFIED');
    // ...but the thing does not exist, so it must not ship
    expect(claim.capability).toBe('unbuilt');
    expect(publicClaim('surface.fourview.console')).toBeNull();
  });

  /**
   * DERIVED FROM THE REGISTRY, not a hand-kept list of keys.
   *
   * This named `surface.proof.room` and went red the day that surface was correctly marked
   * BUILT — the Case Study OS shipped and `/proof` now does render records carrying their
   * evidence class, which the registry entry documents at length. The claim was right to
   * start publishing; the test was holding a snapshot of which surfaces existed in August.
   *
   * Enumerating the unbuilt ones keeps the actual guarantee — nothing marked `unbuilt` may
   * publish — and makes the test correct by construction as surfaces ship. A surface going
   * live now updates one field instead of a field and a test.
   */
  it('blocks every unbuilt surface, whichever they currently are', () => {
    const unbuilt = CLAIMS.filter((c) => c.capability === 'unbuilt');
    // A guard over an empty set proves nothing; if every surface ships, delete this test
    // rather than let it pass vacuously.
    expect(unbuilt.length).toBeGreaterThan(0);
    unbuilt.forEach((c) => {
      expect(publicClaim(c.key)).toBeNull();
    });
  });

  it('allows verified claims about surfaces that do exist', () => {
    expect(publicClaim('surface.readiness.rollup')).not.toBeNull();
    expect(publicClaim('surface.free.workspace')).not.toBeNull();
  });
});

describe('route scoping', () => {
  it('honours a wildcard', () => {
    expect(isApprovedForRoute(getClaim('anthropic.capability') as Claim, '/anything')).toBe(true);
  });

  it('permits an explicitly approved route', () => {
    // Same reasoning as the pricing happy path: the property under test is that an approved
    // route publishes and an unapproved one does not (the next case), which the copy does
    // not participate in.
    const claim = getClaim('pricing.team') as Claim;
    expect(publicClaim('pricing.team', '/pricing')).toBe(claim.publicWording);
    expect(publicClaim('pricing.team', '/pricing')).toMatch(/\$\d/);
  });

  it('blocks a route that was not approved', () => {
    expect(publicClaim('pricing.team', '/')).toBeNull();
  });
});

describe('boundary cases', () => {
  it('treats an empty approvedRoutes list as unpublishable even when verified', () => {
    const synthetic: Claim = {
      key: 'synthetic.empty',
      publicWording: 'x',
      verification: 'VERIFIED',
      capability: 'live',
      evidenceSource: 'synthetic fixture for the boundary case',
      owner: 'test',
      lastVerifiedAt: '2026-08-07',
      approvedRoutes: [],
      requiresSampleLabel: false,
    };
    expect(isPublishable(synthetic)).toBe(false);
  });

  it('permits ILLUSTRATIVE claims, which exist to be labelled rather than hidden', () => {
    const synthetic: Claim = {
      key: 'synthetic.illustrative',
      publicWording: 'x',
      verification: 'ILLUSTRATIVE',
      capability: 'live',
      evidenceSource: 'synthetic fixture',
      owner: 'test',
      lastVerifiedAt: '2026-08-07',
      approvedRoutes: ['*'],
      requiresSampleLabel: true,
    };
    expect(isPublishable(synthetic)).toBe(true);
  });

  it('reports sample-label requirements, defaulting false for unknown keys', () => {
    expect(requiresSampleLabel('surface.readiness.rollup')).toBe(true);
    expect(requiresSampleLabel('company.name')).toBe(false);
    expect(requiresSampleLabel('nope')).toBe(false);
  });
});

describe('idempotency', () => {
  it('returns the same result across repeated calls', () => {
    const a = publicClaim('pricing.free');
    const b = publicClaim('pricing.free');
    expect(a).toBe(b);
    expect(publicClaim('anthropic.partner')).toBeNull();
    expect(publicClaim('anthropic.partner')).toBeNull();
  });

  it('does not mutate the registry when resolving claims', () => {
    const before = JSON.stringify(CLAIMS);
    publicClaim('pricing.free');
    publicClaim('anthropic.partner');
    blockedClaims();
    expect(JSON.stringify(CLAIMS)).toBe(before);
  });
});

describe('blockedClaims — the audit surface', () => {
  it('lists every barred claim with a reason attached', () => {
    const blocked = blockedClaims();
    expect(blocked.length).toBeGreaterThan(0);
    blocked.forEach((c) => expect(c.evidenceSource.length).toBeGreaterThan(10));
  });

  it('includes the highest-exposure items found by the audit', () => {
    const keys = blockedClaims().map((c) => c.key);
    expect(keys).toEqual(
      expect.arrayContaining([
        'anthropic.partner',
        'credential.cca',
        'casestudy.fabricated',
        'surface.fourview.console',
        'pricing.repo.1788',
      ]),
    );
  });
});

/**
 * The AI Pilot price. Four routed, live pages quote it, and until 2026-12-11 all ten
 * occurrences were hand-typed literals with no constant, no registry key and no row
 * anywhere - so nothing in the build could notice one page disagreeing with another.
 *
 * These tests guard the two failure modes the arrangement introduces: the figure drifting
 * away from the registry, and the "priced on a call" fallback shipping as the live state
 * because the claim was quietly retired under the pages that depend on it.
 */
describe('AI_PILOT_PRICE - the pilot price of record', () => {
  const FALLBACK = 'priced on a call';

  it('is publishable, so the pages quote a price rather than the fallback', () => {
    const claim = getClaim('pricing.aiPilot') as Claim;
    expect(claim).toBeDefined();
    expect(isPublishable(claim)).toBe(true);
    expect(AI_PILOT_PRICE).not.toBe(FALLBACK);
  });

  it('is the registry wording verbatim, never a second copy of the figure', () => {
    expect(AI_PILOT_PRICE).toBe(getClaim('pricing.aiPilot')?.publicWording);
  });

  it('renders on every pilot route the app actually serves', () => {
    // These four are the routes declared in App.tsx. A page added without its route
    // added here renders the fallback, which is why the list is asserted, not assumed.
    for (const route of ['/ai-pilot', '/ai-pilot/transport', '/ai-pilot/construction', '/ai-pilot/care']) {
      expect(publicClaim('pricing.aiPilot', route)).toBe(AI_PILOT_PRICE);
    }
  });

  it('does not leak onto the pricing ladder, which scopes its own figures', () => {
    const claim = getClaim('pricing.aiPilot') as Claim;
    expect(claim.approvedRoutes).not.toContain('*');
    expect(isApprovedForRoute(claim, '/pricing')).toBe(false);
    expect(publicClaim('pricing.aiPilot', '/pricing')).toBeNull();
  });

  it('degrades to a phrase rather than a stale number if the claim is ever withdrawn', () => {
    // Proves the fallback path: a key that is not publishable yields null, so the
    // ?? in AI_PILOT_PRICE can only ever produce wording, never an old price.
    expect(publicClaim('pricing.retired.4500', '/ai-pilot')).toBeNull();
    expect(FALLBACK).not.toMatch(/\d/);
  });
});
