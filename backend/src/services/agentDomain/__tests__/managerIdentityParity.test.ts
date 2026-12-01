/**
 * `manager_identity_id` is stated TWICE for every domain, and nothing compared the two.
 *
 * ## The bug this test exists for, which reached production
 *
 * AF12.27 (2026-12-01) added the `recruiting` domain. Its manager, Vivek Kumar Burra, was first
 * recorded with a DERIVED org-member id because a listing of the agent-domain org appeared to show
 * he had no row; it was truncated at 33 of 38 members and he does have one. The registry was
 * corrected to the measured id, a test was added asserting the registry holds the measured id and
 * not the derived one, and that test passed.
 *
 * The domain still provisioned with the WRONG id, because the registry is not what the provisioner
 * reads. `agentDomainProvisionPlan.ts:307` takes `manager_identity_id: matrix.manager_identity_id`
 * — from the capability matrix JSON. The JSON still carried the derived value. One fact, two
 * files, one of them fixed.
 *
 * ## Why it was silent, which is the part worth keeping
 *
 * `resolveOwnerIdentityIds` matches a manager on EMAIL and returns their real org-member id;
 * `loadProvisionedDomainsForOwner` compares that against this column. A real id versus an invented
 * one is simply no match, so Vivek was not the manager of his own domain and nothing anywhere
 * said so. It was found by reading production after provisioning, not by any test.
 *
 * ## What this asserts
 *
 * That the two sources agree, for every domain, in both directions. Not just the two new ones:
 * the same drift is possible on any of the twelve, and a test scoped to the change that caused it
 * would not have caught the next one.
 */
import { AGENT_DOMAINS } from '../agentDomainRegistry';
import { loadAllMatrices } from '../capabilityRecord';

describe('manager_identity_id agrees between the registry and the capability matrix', () => {
  const matrices = loadAllMatrices();

  it('POSITIVE CONTROL: there really are domains and matrices to compare', () => {
    // Without this, every assertion below would pass vacuously over an empty set.
    expect(AGENT_DOMAINS.length).toBe(12);
    expect(matrices.size).toBe(12);
  });

  it.each([...AGENT_DOMAINS.map((d) => d.domain_key)])(
    '%s: the matrix and the registry name the same manager',
    (key) => {
      const domain = AGENT_DOMAINS.find((d) => d.domain_key === key)!;
      const matrix = matrices.get(key)!;
      expect(matrix.manager_identity_id).toBe(domain.manager_identity_id);
    },
  );

  it('every id is a uuid, so neither source can hold a name or an email', () => {
    const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
    for (const d of AGENT_DOMAINS) {
      expect(d.manager_identity_id).toMatch(UUID);
      expect(matrices.get(d.domain_key)!.manager_identity_id).toMatch(UUID);
    }
  });

  /**
   * The specific regression, pinned by value. The generic parity above would have caught it, but
   * this says WHICH id is right, so a future edit cannot "fix" the disagreement by changing the
   * registry back to the derived one and making both sources equally wrong.
   */
  it('recruiting names Vivek\'s MEASURED org-member row, in both places', () => {
    const MEASURED = '318f46f8-d380-4563-9f66-a786d2117d20';
    const DERIVED_AND_WRONG = '8d44b066-dd88-5e5a-bff8-130a95556e7c';
    const registry = AGENT_DOMAINS.find((d) => d.domain_key === 'recruiting')!;
    const matrix = matrices.get('recruiting')!;

    expect(registry.manager_identity_id).toBe(MEASURED);
    expect(matrix.manager_identity_id).toBe(MEASURED);
    expect(registry.manager_identity_id).not.toBe(DERIVED_AND_WRONG);
    expect(matrix.manager_identity_id).not.toBe(DERIVED_AND_WRONG);
  });

  it('the matrix also names the accountable human, and it is a person not an id', () => {
    // A cheap guard on the other half of the pair: the matrix carries both, and they should not
    // be swapped or blank.
    for (const d of AGENT_DOMAINS) {
      const m = matrices.get(d.domain_key)!;
      expect(typeof m.accountable_human).toBe('string');
      expect(m.accountable_human.trim().length).toBeGreaterThan(2);
      expect(m.accountable_human).not.toMatch(/^[0-9a-f-]{36}$/);
    }
  });
});
