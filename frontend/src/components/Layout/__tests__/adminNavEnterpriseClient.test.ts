import { NAV_GROUPS, PINNED_LINKS, sectionForPath } from '../adminNav';

/**
 * W41 (Ali, 2026-11-29): "there should only be an Enterprise Client". Business Accounts leaves the
 * menu, but its pages stay reachable from each client, under the same 'revenue' section they had,
 * so a revenue-scoped person is not bounced off the link and nobody else gains it.
 */
describe('W41 one Enterprise Client in the menu', () => {
  const paths = NAV_GROUPS.flatMap((g) => g.links.map((l) => l.path));

  it('the menu has Enterprise Clients and no Business Accounts', () => {
    // RV1.4: Enterprise Clients is the Revenue workspace's Enterprise section, reached through the one Revenue entry.
    expect(paths).not.toContain('/admin/enterprise-clients');
    expect(PINNED_LINKS.find((l) => l.label === 'Revenue')?.alsoActiveOn).toContain('/admin/enterprise-clients');
    expect(paths).not.toContain('/admin/business-accounts');
    expect(NAV_GROUPS.flatMap((g) => g.links.map((l) => l.label))).not.toContain('Business Accounts');
  });

  it('the account pages keep the revenue section', () => {
    expect(sectionForPath('/admin/business-accounts')).toBe('revenue');
    expect(sectionForPath('/admin/business-accounts/0b6f3d2e-1111-4222-8333-944455556666')).toBe('revenue');
    expect(sectionForPath('/admin/enterprise-clients')).toBe('revenue');
  });
});
