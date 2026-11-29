import {
  canEditCost,
  canSeePerPerson,
  costAccessFor,
  refusalReason,
} from '../costPanelAccess';

/**
 * R28 - the gate on individual compensation.
 *
 * Ali: "Cost panel can only be seen by Super Admins. Taiwo can see top level costs, but Ram and
 * Ali and super admins can actually drill down and adjust the numbers." Then, once shown that
 * `ram@` and `taiwo@` held the SAME role: "make Ram a super admin and remove the allowlist."
 *
 * Ram was promoted in production on 2026-11-29 and the full tier is now purely
 * `role === 'super_admin'`. So these assert the OPPOSITE of what the first version asserted:
 * Ram gets full access from his role, and a plain `admin` gets nothing even at his address.
 * That inversion is the point of this file.
 */
describe('the three tiers', () => {
  it('gives a super admin full access on role alone', () => {
    expect(costAccessFor({ email: 'someone@colaberry.com', role: 'super_admin' })).toBe('full');
  });

  it('gives Ali full access', () => {
    expect(costAccessFor({ email: 'ali@colaberry.com', role: 'super_admin' })).toBe('full');
  });

  it('grants the full tier on role alone, consulting no address at all', () => {
    // The proof the allowlist is gone: an address nobody has heard of, carrying the role.
    expect(costAccessFor({ email: 'brand-new-hire@colaberry.com', role: 'super_admin' })).toBe('full');
    expect(costAccessFor({ email: null, role: 'super_admin' })).toBe('full');
  });

  it('gives Ram full access through his role, now that he holds it', () => {
    expect(costAccessFor({ email: 'ram@colaberry.com', role: 'super_admin' })).toBe('full');
  });

  /**
   * The regression that matters after the allowlist came out. Ram's OLD role must now grant
   * nothing. If this ever returns 'full' again, either the allowlist crept back or someone
   * widened FULL_ROLE to include plain admins, and six other people would see every salary.
   */
  it('gives Ram NOTHING on his old admin role, because the allowlist is gone', () => {
    expect(costAccessFor({ email: 'ram@colaberry.com', role: 'admin' })).toBe('none');
  });

  it('still gives Taiwo summary only, the one address left named', () => {
    expect(costAccessFor({ email: 'taiwo@colaberry.com', role: 'admin' })).toBe('summary');
  });

  it('does not promote Taiwo just because she is named', () => {
    expect(costAccessFor({ email: 'taiwo@colaberry.com', role: 'admin' })).not.toBe('full');
  });

  it('leaves ram+sales alone, which was deliberately not promoted', () => {
    expect(costAccessFor({ email: 'ram+sales@colaberry.com', role: 'sales' })).toBe('none');
  });

  it('refuses an ordinary admin', () => {
    expect(costAccessFor({ email: 'sohail@colaberry.com', role: 'admin' })).toBe('none');
  });

  it('refuses sales, ai_staff and anything unrecognised', () => {
    for (const role of ['sales', 'ai_staff', 'participant', '', 'SUPER_ADMIN']) {
      expect(costAccessFor({ email: 'someone@colaberry.com', role })).toBe('none');
    }
  });
});

describe('deny by default', () => {
  it('refuses a missing viewer', () => {
    expect(costAccessFor(null)).toBe('none');
    expect(costAccessFor(undefined)).toBe('none');
  });

  it('refuses a viewer with no email and no role', () => {
    expect(costAccessFor({})).toBe('none');
    expect(costAccessFor({ email: null, role: null })).toBe('none');
  });

  /**
   * A scoped staff token is refused at ANY address, including one on the allowlist. Otherwise a
   * section change in mgmtSectionGate.ts could silently grant payroll access from another file.
   */
  it('refuses a scoped mgmt role even when the email is on the full allowlist', () => {
    expect(costAccessFor({ email: 'ali@colaberry.com', role: 'super_admin', mgmt_role: 'owner' })).toBe('none');
    expect(costAccessFor({ email: 'ram@colaberry.com', role: 'super_admin', mgmt_role: 'admin' })).toBe('none');
  });

  it('refuses a scoped mgmt role at the summary tier too', () => {
    expect(costAccessFor({ email: 'taiwo@colaberry.com', role: 'admin', mgmt_role: 'revenue' })).toBe('none');
  });
});

describe('an address is matched the way the database really stores it', () => {
  it('matches regardless of case, because admin_users is not normalised', () => {
    expect(costAccessFor({ email: 'TAIWO@COLABERRY.COM', role: 'admin' })).toBe('summary');
  });

  it('tolerates surrounding whitespace', () => {
    expect(costAccessFor({ email: '  taiwo@colaberry.com  ', role: 'admin' })).toBe('summary');
  });

  it('does not match a lookalike of the one address still named', () => {
    // A substring or suffix match would hand an outside domain the totals.
    expect(costAccessFor({ email: 'taiwo@colaberry.com.evil.com', role: 'admin' })).toBe('none');
    expect(costAccessFor({ email: 'nottaiwo@colaberry.com', role: 'admin' })).toBe('none');
    expect(costAccessFor({ email: 'taiwo@gmail.com', role: 'admin' })).toBe('none');
  });
});

describe('what each tier may actually do', () => {
  it('lets only the full tier edit', () => {
    expect(canEditCost({ email: 'ali@colaberry.com', role: 'super_admin' })).toBe(true);
    expect(canEditCost({ email: 'ram@colaberry.com', role: 'super_admin' })).toBe(true);
    expect(canEditCost({ email: 'taiwo@colaberry.com', role: 'admin' })).toBe(false);
    expect(canEditCost({ email: 'sohail@colaberry.com', role: 'admin' })).toBe(false);
  });

  it('lets only the full tier see a person\'s pay', () => {
    expect(canSeePerPerson({ email: 'ram@colaberry.com', role: 'super_admin' })).toBe(true);
    // The single most important assertion in this file.
    expect(canSeePerPerson({ email: 'taiwo@colaberry.com', role: 'admin' })).toBe(false);
  });
});

describe('a refusal says something useful', () => {
  it('names the role mismatch rather than saying "admin required"', () => {
    const why = refusalReason({ email: 'sohail@colaberry.com', role: 'admin' });
    expect(why).toContain('Being an admin is not sufficient');
    expect(why).toContain('limited to super admins');
  });

  it('says why a scoped login is refused', () => {
    expect(refusalReason({ email: 'x@colaberry.com', role: 'admin', mgmt_role: 'revenue' }))
      .toContain('individual compensation');
  });

  it('says when there was no identity at all', () => {
    expect(refusalReason(null)).toContain('No identity');
  });
});
