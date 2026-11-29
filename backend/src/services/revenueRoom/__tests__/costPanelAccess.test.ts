import {
  canEditCost,
  canSeePerPerson,
  costAccessFor,
  refusalReason,
} from '../costPanelAccess';

/**
 * R28 — the gate on individual compensation.
 *
 * Ali: "Cost panel can only be seen by Super Admins. Taiwo can see top level costs, but Ram and
 * Ali and super admins can actually drill down and adjust the numbers."
 *
 * The hazard this file exists for is specific and was measured: `ram@` and `taiwo@` hold the
 * SAME role in production, plain `admin`. So every test below that separates them is testing
 * the thing a role check would have got wrong, and the first one to delete if someone later
 * "simplifies" this to `role === 'admin'`.
 */
describe('the three tiers', () => {
  it('gives a super admin full access on role alone', () => {
    expect(costAccessFor({ email: 'someone@colaberry.com', role: 'super_admin' })).toBe('full');
  });

  it('gives Ali full access', () => {
    expect(costAccessFor({ email: 'ali@colaberry.com', role: 'super_admin' })).toBe('full');
  });

  it('gives Ram full access even though he is only role admin', () => {
    // The whole reason this module is not a role check.
    expect(costAccessFor({ email: 'ram@colaberry.com', role: 'admin' })).toBe('full');
  });

  it('gives Taiwo summary only, from the SAME role that gives Ram full', () => {
    expect(costAccessFor({ email: 'taiwo@colaberry.com', role: 'admin' })).toBe('summary');
    expect(costAccessFor({ email: 'ram@colaberry.com', role: 'admin' })).toBe('full');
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
    expect(costAccessFor({ email: 'ali@colaberry.com', role: 'admin', mgmt_role: 'owner' })).toBe('none');
    expect(costAccessFor({ email: 'ram@colaberry.com', role: 'super_admin', mgmt_role: 'admin' })).toBe('none');
  });

  it('refuses a scoped mgmt role at the summary tier too', () => {
    expect(costAccessFor({ email: 'taiwo@colaberry.com', role: 'admin', mgmt_role: 'revenue' })).toBe('none');
  });
});

describe('an address is matched the way the database really stores it', () => {
  it('matches regardless of case, because admin_users is not normalised', () => {
    expect(costAccessFor({ email: 'Ram@Colaberry.com', role: 'admin' })).toBe('full');
    expect(costAccessFor({ email: 'TAIWO@COLABERRY.COM', role: 'admin' })).toBe('summary');
  });

  it('tolerates surrounding whitespace', () => {
    expect(costAccessFor({ email: '  ali@colaberry.com  ', role: 'admin' })).toBe('full');
  });

  it('does not match a lookalike address', () => {
    // A substring or suffix match would hand access to an outside domain.
    expect(costAccessFor({ email: 'ram@colaberry.com.evil.com', role: 'admin' })).toBe('none');
    expect(costAccessFor({ email: 'notram@colaberry.com', role: 'admin' })).toBe('none');
    expect(costAccessFor({ email: 'ram@gmail.com', role: 'admin' })).toBe('none');
  });
});

describe('what each tier may actually do', () => {
  it('lets only the full tier edit', () => {
    expect(canEditCost({ email: 'ali@colaberry.com', role: 'super_admin' })).toBe(true);
    expect(canEditCost({ email: 'ram@colaberry.com', role: 'admin' })).toBe(true);
    expect(canEditCost({ email: 'taiwo@colaberry.com', role: 'admin' })).toBe(false);
    expect(canEditCost({ email: 'sohail@colaberry.com', role: 'admin' })).toBe(false);
  });

  it('lets only the full tier see a person\'s pay', () => {
    expect(canSeePerPerson({ email: 'ram@colaberry.com', role: 'admin' })).toBe(true);
    // The single most important assertion in this file.
    expect(canSeePerPerson({ email: 'taiwo@colaberry.com', role: 'admin' })).toBe(false);
  });
});

describe('a refusal says something useful', () => {
  it('names the role mismatch rather than saying "admin required"', () => {
    const why = refusalReason({ email: 'sohail@colaberry.com', role: 'admin' });
    expect(why).toContain('Being an admin is not sufficient');
    expect(why).toContain('Taiwo sees totals only');
  });

  it('says why a scoped login is refused', () => {
    expect(refusalReason({ email: 'x@colaberry.com', role: 'admin', mgmt_role: 'revenue' }))
      .toContain('individual compensation');
  });

  it('says when there was no identity at all', () => {
    expect(refusalReason(null)).toContain('No identity');
  });
});
