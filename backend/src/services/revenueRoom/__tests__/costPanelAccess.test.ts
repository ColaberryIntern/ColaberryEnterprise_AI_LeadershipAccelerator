import {
  canEditCost,
  canSeePerPerson,
  costAccessFor,
  refusalReason,
} from '../costPanelAccess';

/**
 * R28 — the gate on individual compensation.
 *
 * Ali, 2026-12-06: *"make sure me and Ram are the only ones that can see"*, and then, the same
 * evening: *"admin@ is mine alone, add it back"*.
 *
 * ── THREE ADDRESSES, TWO PEOPLE ──────────────────────────────────────────────────────────
 *
 * `admin@colaberry.com` reads like a shared account and was refused on that assumption, which
 * locked Ali out of his own panel inside the hour — it is the login his browser is actually on.
 * So the list holds a third entry that is not a third person.
 *
 * That makes the shape of this file important. A test named for a person would now assert
 * nothing a reader could check, so the assertions are about the RULE: a named address plus the
 * role, nothing else, failing closed in every direction. The most valuable test here is still
 * the one that refuses a super admin, because the rule's whole purpose is that the role is not
 * what decides.
 */
describe('a named address AND the role, and nothing else', () => {
  it('gives Ali full access on either of his logins', () => {
    expect(costAccessFor({ email: 'ali@colaberry.com', role: 'super_admin' })).toBe('full');
    expect(costAccessFor({ email: 'admin@colaberry.com', role: 'super_admin' })).toBe('full');
  });

  it('gives Ram full access', () => {
    expect(costAccessFor({ email: 'ram@colaberry.com', role: 'super_admin' })).toBe('full');
  });

  /**
   * THE REGRESSION THIS FILE EXISTS FOR. The previous rule granted on `role === 'super_admin'`
   * alone, so every super admin saw every salary and any future promotion would have handed
   * over the payroll with no deploy. If these ever return 'full', the gate has gone back to
   * trusting the role.
   */
  it('refuses any super admin who is not on the list, present or future', () => {
    for (const email of ['brand-new-hire@colaberry.com', 'someone@colaberry.com',
      'ceo@colaberry.com', 'support@colaberry.com']) {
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
    for (const email of ['ali@colaberry.com', 'admin@colaberry.com', 'ram@colaberry.com']) {
      expect(costAccessFor({ email, role: 'admin' })).toBe('none');
      expect(costAccessFor({ email, role: null })).toBe('none');
    }
  });

  it('leaves ram+sales alone, a separate login that was never promoted', () => {
    expect(costAccessFor({ email: 'ram+sales@colaberry.com', role: 'sales' })).toBe('none');
    expect(costAccessFor({ email: 'ram+sales@colaberry.com', role: 'super_admin' })).toBe('none');
  });

  it('refuses every other role at a named address', () => {
    for (const role of ['sales', 'ai_staff', 'participant', '', 'SUPER_ADMIN', 'Super_Admin']) {
      expect(costAccessFor({ email: 'ali@colaberry.com', role })).toBe('none');
      expect(costAccessFor({ email: 'admin@colaberry.com', role })).toBe('none');
    }
  });

  /**
   * The list is closed. Written as a property over a wide spread of plausible company
   * addresses so that adding a fourth entry has to be a deliberate edit to the set, not
   * something a loosened comparison can do by accident.
   */
  it('grants exactly three addresses and no others', () => {
    const granted = ['ali@colaberry.com', 'admin@colaberry.com', 'ram@colaberry.com',
      'sohail@colaberry.com', 'taiwo@colaberry.com', 'ram+sales@colaberry.com',
      'kes@colaberry.com', 'info@colaberry.com', 'accounting@colaberry.com',
      'admin@colaberry.ai', 'ali@refactored.ai']
      .filter((email) => costAccessFor({ email, role: 'super_admin' }) === 'full');

    expect(granted.sort()).toEqual(['admin@colaberry.com', 'ali@colaberry.com', 'ram@colaberry.com']);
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
   * A scoped staff token is refused at ANY address, including every named one. Otherwise a
   * section change in mgmtSectionGate.ts could silently grant payroll access from another file.
   */
  it('refuses a scoped mgmt role even at a named address with the role', () => {
    expect(costAccessFor({ email: 'ali@colaberry.com', role: 'super_admin', mgmt_role: 'owner' })).toBe('none');
    expect(costAccessFor({ email: 'admin@colaberry.com', role: 'super_admin', mgmt_role: 'owner' })).toBe('none');
    expect(costAccessFor({ email: 'ram@colaberry.com', role: 'super_admin', mgmt_role: 'admin' })).toBe('none');
    expect(costAccessFor({ email: 'ram@colaberry.com', role: 'super_admin', mgmt_role: 'revenue' })).toBe('none');
  });
});

describe('an address is matched the way the database really stores it', () => {
  it('matches regardless of case, because admin_users is not normalised', () => {
    expect(costAccessFor({ email: 'ALI@COLABERRY.COM', role: 'super_admin' })).toBe('full');
    expect(costAccessFor({ email: 'Admin@Colaberry.com', role: 'super_admin' })).toBe('full');
    expect(costAccessFor({ email: 'Ram@Colaberry.com', role: 'super_admin' })).toBe('full');
  });

  it('tolerates surrounding whitespace', () => {
    expect(costAccessFor({ email: '  ram@colaberry.com  ', role: 'super_admin' })).toBe('full');
    expect(costAccessFor({ email: 'ali@colaberry.com', role: '  super_admin  ' })).toBe('full');
  });

  it('does not match a lookalike of any named address', () => {
    // A substring or suffix match would hand an outside domain the payroll.
    for (const email of ['ali@colaberry.com.evil.com', 'notali@colaberry.com', 'ali@gmail.com',
      'ram@colaberry.com.attacker.net', 'xram@colaberry.com', 'ali@colaberry.co',
      'admin@colaberry.com.evil.com', 'xadmin@colaberry.com', 'admin@colaberry.co']) {
      expect(costAccessFor({ email, role: 'super_admin' })).toBe('none');
    }
  });
});

describe('what the full tier may actually do', () => {
  it('lets only the named accounts edit', () => {
    expect(canEditCost({ email: 'ali@colaberry.com', role: 'super_admin' })).toBe(true);
    expect(canEditCost({ email: 'admin@colaberry.com', role: 'super_admin' })).toBe(true);
    expect(canEditCost({ email: 'ram@colaberry.com', role: 'super_admin' })).toBe(true);
    expect(canEditCost({ email: 'taiwo@colaberry.com', role: 'admin' })).toBe(false);
    expect(canEditCost({ email: 'sohail@colaberry.com', role: 'super_admin' })).toBe(false);
  });

  it('lets only the named accounts see a person\'s pay', () => {
    // The single most important assertion in this file.
    expect(canSeePerPerson({ email: 'ali@colaberry.com', role: 'super_admin' })).toBe(true);
    expect(canSeePerPerson({ email: 'admin@colaberry.com', role: 'super_admin' })).toBe(true);
    expect(canSeePerPerson({ email: 'ram@colaberry.com', role: 'super_admin' })).toBe(true);
    expect(canSeePerPerson({ email: 'taiwo@colaberry.com', role: 'admin' })).toBe(false);
    expect(canSeePerPerson({ email: 'sohail@colaberry.com', role: 'super_admin' })).toBe(false);
  });
});

/**
 * ── THE REFUSAL IS THE PART THAT FAILED A HUMAN ──────────────────────────────────────────
 *
 * The old message read "The cost panel is limited to Ali and Ram by name" — shown to Ali, on a
 * login of his own, while he was looking for the panel. It was true and it was useless: it
 * named people, and this rule decides on addresses, so the one fact he needed (which address
 * the server had just read) was the one it withheld. It took an nginx log to recover.
 */
describe('a refusal says which address was read', () => {
  it('names the signed-in address, because that is what the rule decided on', () => {
    const why = refusalReason({ email: 'taiwo@colaberry.com', role: 'admin' });
    expect(why).toContain('taiwo@colaberry.com');
    expect(why).toContain('being a super admin is not sufficient');
  });

  it('tells a reader with a second login what to do about it', () => {
    expect(refusalReason({ email: 'someone@colaberry.com', role: 'super_admin' }))
      .toContain('sign in on that one');
  });

  /**
   * It must not answer "who CAN see this?". A refused caller learning which three accounts
   * hold the payroll has been handed the list worth attacking.
   */
  it('never lists the accounts that are allowed', () => {
    const why = refusalReason({ email: 'stranger@colaberry.com', role: 'super_admin' });
    for (const secret of ['ali@colaberry.com', 'admin@colaberry.com', 'ram@colaberry.com']) {
      expect(why).not.toContain(secret);
    }
  });

  it('says so plainly when the token carries no address at all', () => {
    const why = refusalReason({ email: null, role: 'super_admin' });
    expect(why).toContain('no email address');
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
