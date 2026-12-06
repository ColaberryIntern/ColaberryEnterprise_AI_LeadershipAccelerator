import {
  canEditCost,
  canSeePerPerson,
  costAccessFor,
  refusalReason,
} from '../costPanelAccess';

/**
 * R28 — the gate on individual compensation.
 *
 * Ali, 2026-12-06: *"make sure me and Ram are the only ones that can see"*.
 *
 * This file asserts the OPPOSITE of its previous version in two places, and the inversions are
 * the point. The old rule granted the full tier on `role === 'super_admin'` alone, and gave
 * Taiwo a totals-only tier by name. Measured in production the same day, that rule let THREE
 * accounts reach per-person pay — `ali@`, `ram@` and `admin@colaberry.com`, a shared login
 * belonging to nobody in particular — so a role check could not express the instruction.
 *
 * So: the full tier is two named addresses AND the role, there is no summary tier at all, and
 * the most valuable test here is the one that refuses a super admin.
 */
describe('only two people, by name', () => {
  it('gives Ali full access', () => {
    expect(costAccessFor({ email: 'ali@colaberry.com', role: 'super_admin' })).toBe('full');
  });

  it('gives Ram full access', () => {
    expect(costAccessFor({ email: 'ram@colaberry.com', role: 'super_admin' })).toBe('full');
  });

  /**
   * THE REGRESSION THIS FILE EXISTS FOR. `admin@colaberry.com` is a real `super_admin` row in
   * production and a shared login. Under the previous rule it saw every salary. If this ever
   * returns 'full' again, the gate has gone back to trusting the role and a generic account has
   * the payroll.
   */
  it('refuses the shared admin@ login, though it is a genuine super admin', () => {
    expect(costAccessFor({ email: 'admin@colaberry.com', role: 'super_admin' })).toBe('none');
  });

  it('refuses any other super admin, present or future', () => {
    // The inversion of the old "grants on role alone, consulting no address" test.
    for (const email of ['brand-new-hire@colaberry.com', 'someone@colaberry.com', 'ceo@colaberry.com']) {
      expect(costAccessFor({ email, role: 'super_admin' })).toBe('none');
    }
    expect(costAccessFor({ email: null, role: 'super_admin' })).toBe('none');
  });

  it('refuses Taiwo, who used to see totals', () => {
    // Her totals-only tier was removed with the summary view on 2026-12-06. Asserted rather
    // than left implicit, because it is a deliberate reversal of Ali's 2026-11-29 decision.
    expect(costAccessFor({ email: 'taiwo@colaberry.com', role: 'admin' })).toBe('none');
    expect(costAccessFor({ email: 'taiwo@colaberry.com', role: 'super_admin' })).toBe('none');
  });

  it('fails closed if a named account loses the role', () => {
    // The mistake this rule prefers to make: locking Ali out, never showing someone the payroll.
    expect(costAccessFor({ email: 'ali@colaberry.com', role: 'admin' })).toBe('none');
    expect(costAccessFor({ email: 'ram@colaberry.com', role: 'admin' })).toBe('none');
    expect(costAccessFor({ email: 'ali@colaberry.com', role: null })).toBe('none');
  });

  it('leaves ram+sales alone, a separate login that was never promoted', () => {
    expect(costAccessFor({ email: 'ram+sales@colaberry.com', role: 'sales' })).toBe('none');
    expect(costAccessFor({ email: 'ram+sales@colaberry.com', role: 'super_admin' })).toBe('none');
  });

  it('refuses every other role at a named address', () => {
    for (const role of ['sales', 'ai_staff', 'participant', '', 'SUPER_ADMIN', 'Super_Admin']) {
      expect(costAccessFor({ email: 'ali@colaberry.com', role })).toBe('none');
    }
  });
});

describe('the summary tier is gone, not emptied', () => {
  /**
   * A property rather than an example: no input may produce any tier but these two. An
   * unreachable 'summary' would be worse than none, because the next reader would believe
   * somebody was on it.
   */
  it('never returns anything but none or full', () => {
    const emails = ['ali@colaberry.com', 'ram@colaberry.com', 'taiwo@colaberry.com',
      'admin@colaberry.com', 'sohail@colaberry.com', '', null];
    const roles = ['super_admin', 'admin', 'sales', 'ai_staff', '', null];
    for (const email of emails) {
      for (const role of roles) {
        for (const mgmt of [null, 'owner', 'revenue']) {
          const got = costAccessFor({ email, role, mgmt_role: mgmt });
          expect(['none', 'full']).toContain(got);
        }
      }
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
   * A scoped staff token is refused at ANY address, including the two named ones. Otherwise a
   * section change in mgmtSectionGate.ts could silently grant payroll access from another file.
   */
  it('refuses a scoped mgmt role even at a named address with the role', () => {
    expect(costAccessFor({ email: 'ali@colaberry.com', role: 'super_admin', mgmt_role: 'owner' })).toBe('none');
    expect(costAccessFor({ email: 'ram@colaberry.com', role: 'super_admin', mgmt_role: 'admin' })).toBe('none');
    expect(costAccessFor({ email: 'ram@colaberry.com', role: 'super_admin', mgmt_role: 'revenue' })).toBe('none');
  });
});

describe('an address is matched the way the database really stores it', () => {
  it('matches regardless of case, because admin_users is not normalised', () => {
    expect(costAccessFor({ email: 'ALI@COLABERRY.COM', role: 'super_admin' })).toBe('full');
    expect(costAccessFor({ email: 'Ram@Colaberry.com', role: 'super_admin' })).toBe('full');
  });

  it('tolerates surrounding whitespace', () => {
    expect(costAccessFor({ email: '  ram@colaberry.com  ', role: 'super_admin' })).toBe('full');
    expect(costAccessFor({ email: 'ali@colaberry.com', role: '  super_admin  ' })).toBe('full');
  });

  it('does not match a lookalike of either named address', () => {
    // A substring or suffix match would hand an outside domain the payroll.
    for (const email of ['ali@colaberry.com.evil.com', 'notali@colaberry.com', 'ali@gmail.com',
      'ram@colaberry.com.attacker.net', 'xram@colaberry.com', 'ali@colaberry.co']) {
      expect(costAccessFor({ email, role: 'super_admin' })).toBe('none');
    }
  });
});

describe('what the full tier may actually do', () => {
  it('lets only the two named accounts edit', () => {
    expect(canEditCost({ email: 'ali@colaberry.com', role: 'super_admin' })).toBe(true);
    expect(canEditCost({ email: 'ram@colaberry.com', role: 'super_admin' })).toBe(true);
    expect(canEditCost({ email: 'admin@colaberry.com', role: 'super_admin' })).toBe(false);
    expect(canEditCost({ email: 'taiwo@colaberry.com', role: 'admin' })).toBe(false);
    expect(canEditCost({ email: 'sohail@colaberry.com', role: 'admin' })).toBe(false);
  });

  it('lets only the two named accounts see a person\'s pay', () => {
    // The single most important assertion in this file.
    expect(canSeePerPerson({ email: 'ali@colaberry.com', role: 'super_admin' })).toBe(true);
    expect(canSeePerPerson({ email: 'ram@colaberry.com', role: 'super_admin' })).toBe(true);
    expect(canSeePerPerson({ email: 'admin@colaberry.com', role: 'super_admin' })).toBe(false);
    expect(canSeePerPerson({ email: 'taiwo@colaberry.com', role: 'admin' })).toBe(false);
  });
});

describe('a refusal says something useful', () => {
  it('names the rule rather than the role, because the role is not what decides', () => {
    const why = refusalReason({ email: 'admin@colaberry.com', role: 'super_admin' });
    expect(why).toContain('Ali and Ram by name');
    expect(why).toContain('being a super admin is not sufficient');
  });

  it('says why a scoped login is refused', () => {
    expect(refusalReason({ email: 'x@colaberry.com', role: 'admin', mgmt_role: 'revenue' }))
      .toContain('individual compensation');
  });

  it('says when there was no identity at all', () => {
    expect(refusalReason(null)).toContain('No identity');
  });

  it('never names a person who is no longer on the list', () => {
    // The old message told the reader "Taiwo sees totals only", which is now false and would
    // send someone looking for a tier that does not exist.
    for (const v of [{ email: 'x@colaberry.com', role: 'admin' }, { email: null, role: null }]) {
      expect(refusalReason(v).toLowerCase()).not.toContain('taiwo');
      expect(refusalReason(v).toLowerCase()).not.toContain('totals');
    }
  });
});
