import { adminGovContractNavEntries } from '../useAdminGovContractsNav';
import type { GovContractCard, GovContractAssignedIntern } from '../../../services/adminGovContractsApi';

const omolola: GovContractAssignedIntern = { identityId: 'id-1', name: 'Omolola', email: 'om@x.com' };

function card(partial: Partial<GovContractCard>): GovContractCard {
  return {
    key: 'op:gov:x', isDecoupled: false, biddingEntity: '', title: null, agency: null, decision: '',
    version: 1, stage: 'in_build', deliveryProjectId: null, establishedCount: 0, readyToAdvance: false,
    zipAttested: false, pursuitKind: 'services', build: null, closeDate: null, assignedInterns: [],
    hasActiveIntern: false, updatedAt: null, createdAt: null, ...partial,
  };
}

/** A contract that SHOULD appear: has a build, an active intern, and a far-future close date. */
function live(partial: Partial<GovContractCard>): GovContractCard {
  return card({ deliveryProjectId: 'dp', hasActiveIntern: true, assignedInterns: [omolola], closeDate: '2099-01-01', ...partial });
}

describe('adminGovContractNavEntries — admin per-contract nav sub-items', () => {
  it('lists a sub-item per live contract, with the assigned intern as the owner, linking to the cockpit', () => {
    const cards = [
      live({ key: 'op:gov:a', title: 'Saratoga Springs Municipal', deliveryProjectId: 'dp1' }),
      live({ key: 'op:gov:b', title: 'Fairfax County ERP', deliveryProjectId: 'dp2' }),
    ];
    expect(adminGovContractNavEntries(cards)).toEqual([
      { key: 'dp1', label: 'Saratoga Springs Municipal', to: '/admin/internship/gov-contract/dp1', owner: 'Omolola', daysLeft: expect.any(Number) },
      { key: 'dp2', label: 'Fairfax County ERP', to: '/admin/internship/gov-contract/dp2', owner: 'Omolola', daysLeft: expect.any(Number) },
    ]);
  });

  it('drops a contract with no build (no deliveryProjectId)', () => {
    expect(adminGovContractNavEntries([live({ deliveryProjectId: null })])).toEqual([]);
  });

  it('drops a contract with no active intern assigned', () => {
    expect(adminGovContractNavEntries([live({ deliveryProjectId: 'dp3', hasActiveIntern: false, assignedInterns: [] })])).toEqual([]);
  });

  it('drops a contract whose close date has passed', () => {
    expect(adminGovContractNavEntries([live({ deliveryProjectId: 'dp4', closeDate: '2020-01-01' })])).toEqual([]);
  });

  it('shows a contract with no resolvable close date — unknown is not treated as expired, and daysLeft is null', () => {
    expect(adminGovContractNavEntries([live({ deliveryProjectId: 'dp5', title: 'No Date', closeDate: null })]))
      .toEqual([{ key: 'dp5', label: 'No Date', to: '/admin/internship/gov-contract/dp5', owner: 'Omolola', daysLeft: null }]);
  });

  it('carries the whole days left to the close date as the KPI badge value', () => {
    const in10 = new Date(Date.now() + 10 * 86_400_000 + 3_600_000).toISOString(); // ~10 days out
    const [e] = adminGovContractNavEntries([live({ deliveryProjectId: 'dpX', closeDate: in10 })]);
    expect(e.daysLeft).toBeGreaterThanOrEqual(9);
    expect(e.daysLeft).toBeLessThanOrEqual(10);
  });

  it('shows "First +N" for multiple assigned interns, and falls back to the key for a missing title', () => {
    const two: GovContractAssignedIntern[] = [omolola, { identityId: 'id-2', name: 'Obi', email: null }];
    expect(adminGovContractNavEntries([live({ key: 'op:gov:d', title: null, deliveryProjectId: 'dp9', assignedInterns: two })]))
      .toEqual([{ key: 'dp9', label: 'op:gov:d', to: '/admin/internship/gov-contract/dp9', owner: 'Omolola +1', daysLeft: expect.any(Number) }]);
  });

  it('shows a contract a staff member is building themselves, with them as the owner', () => {
    const ali: GovContractAssignedIntern = { identityId: 'id-9', name: 'Ali Muwwakkil', email: 'a@x.com' };
    expect(adminGovContractNavEntries([live({ deliveryProjectId: 'dpS', title: 'Orem', hasActiveIntern: false, assignedInterns: [], staffBuilders: [ali] })]))
      .toEqual([{ key: 'dpS', label: 'Orem', to: '/admin/internship/gov-contract/dpS', owner: 'Ali Muwwakkil', daysLeft: expect.any(Number) }]);
  });

  it('names the intern, not the staff member, as owner when both are on the contract', () => {
    const ali: GovContractAssignedIntern = { identityId: 'id-9', name: 'Ali Muwwakkil', email: null };
    const [e] = adminGovContractNavEntries([live({ deliveryProjectId: 'dpB', staffBuilders: [ali] })]);
    expect(e.owner).toBe('Omolola');
  });

  it('still drops a staff-built contract whose close date has passed, or that has no build', () => {
    const ali: GovContractAssignedIntern = { identityId: 'id-9', name: 'Ali', email: null };
    const base = { hasActiveIntern: false, assignedInterns: [], staffBuilders: [ali] };
    expect(adminGovContractNavEntries([live({ ...base, deliveryProjectId: 'dpP', closeDate: '2020-01-01' })])).toEqual([]);
    expect(adminGovContractNavEntries([live({ ...base, deliveryProjectId: null })])).toEqual([]);
  });
});
