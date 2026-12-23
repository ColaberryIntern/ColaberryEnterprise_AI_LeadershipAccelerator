jest.mock('../../../config/env', () => require('../../../__tests__/testSupport/configMocks').envModuleMock({ jwtSecret: 'test-secret' }));
jest.mock('../../../config/database', () => ({ sequelize: { query: jest.fn() } }));
jest.mock('../../factory/govContractsList', () => ({ listGovContractsFor: jest.fn() }));

import { resolveBoardIdentity, type IdentityDeps } from '../boardIdentity';
import { managerDomains } from '../roleTabs';
import { decideTransition, type Actor } from '../../agentDomain/capabilityProposals';

/**
 * RND-43 (CC-20261222-r7k2). agentDomains holds the domains a person manages OR builds, so subtracting it from the role's
 * domains took the manager step away from every recorded domain manager. The identity now carries builtDomains separately.
 */
const deps = (over: Partial<IdentityDeps> = {}): IdentityDeps => ({
  approvers: () => ['ali@colaberry.com'], staffGrant: async () => ({ role: 'curriculum', extras: [], name: 'Swati' }), adminLogin: async () => null,
  govMemberProjects: async () => [], agentDomains: async () => ['curriculum'], enrolledName: async () => null, ...over,
});

describe('RND-43: a domain manager keeps the manager step', () => {
  it('a manager who does not build the domain gets it in managerDomains', async () => {
    const who = await resolveBoardIdentity('swati@colaberry.com', deps({ builtDomains: async () => [] }));
    expect(who.builtDomains).toEqual([]);
    expect(managerDomains(who)).toEqual(['curriculum']);
  });

  it('a manager who also builds the domain still never approves it', async () => {
    const who = await resolveBoardIdentity('megan@colaberry.com', deps({ builtDomains: async () => ['curriculum'] }));
    expect(managerDomains(who)).toEqual([]);
  });

  it('a failed builder lookup falls back to the stricter rule (no key, no manager step), and logs it', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    const who = await resolveBoardIdentity('swati@colaberry.com', deps({ builtDomains: async () => { throw new Error('db down'); } }));
    expect('builtDomains' in who).toBe(false);
    expect(managerDomains(who)).toEqual([]);
    expect(String(warn.mock.calls[0]?.[0])).toContain('board_identity_built_domains_lookup_failed');
    warn.mockRestore();
  });

  it('no builder lookup at all leaves the identity exactly as before (no builtDomains key)', async () => {
    const who = await resolveBoardIdentity('swati@colaberry.com', deps());
    expect('builtDomains' in who).toBe(false);
  });

  it('the fixed manager can now clear the with_manager step, but never on what they proposed themselves', () => {
    const swati: Actor = { email: 'swati@colaberry.com', managerDomains: ['curriculum'], buildDomains: ['curriculum'], finalApprover: false };
    const p = { id: '1', domainKey: 'curriculum', status: 'with_manager' as const, proposedBy: 'intern@x.com' };
    expect(decideTransition(swati, p, 'approve', '')).toEqual({ next: 'with_ali', stage: 'manager' });
    expect(() => decideTransition(swati, { ...p, proposedBy: 'swati@colaberry.com' }, 'approve', '')).toThrow('Someone else decides what you proposed.');
  });
});
