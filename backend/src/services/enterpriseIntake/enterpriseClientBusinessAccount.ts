/**
 * enterpriseClientBusinessAccount - the business account summary on the admin Enterprise Client
 * page (W41). One Enterprise Client: the admin sees the client's account here and links through to
 * its full page (/admin/business-accounts/:id), which stays as the detail view.
 *
 * Never throws: a lookup failure returns null and the card says there is no account to show,
 * logged with its class, so the client page itself never fails over it.
 */
export interface BusinessAccountSummary {
  id: string;
  name: string;
  status: string;
  members: number;
  adminUrl: string;
}

export async function businessAccountFor(orgId: string | null | undefined): Promise<BusinessAccountSummary | null> {
  if (!orgId) return null;
  try {
    // Loaded on use, not at import: the admin route that imports this is loaded in tests with the
    // database stubbed, and the models index defines every model the moment it is imported.
    const { Organization, OrgMember } = await import('../../models');
    const org = await Organization.findByPk(orgId);
    if (!org) return null;
    const members = await OrgMember.count({ where: { org_id: orgId } });
    const o = org as unknown as { id: string; name: string; status: string | null };
    return { id: o.id, name: o.name, status: o.status || 'active', members, adminUrl: `/admin/business-accounts/${o.id}` };
  } catch (err) {
    const e = err as Error;
    console.error(JSON.stringify({
      timestamp: new Date().toISOString(), level: 'error', service: 'enterprise-intake', event: 'enterprise_business_account_read_failed',
      outcome: 'failure', error_class: e?.name || 'UnknownError', context: { org_id: orgId, message: String(e?.message || err).slice(0, 300) },
    }));
    return null;
  }
}
