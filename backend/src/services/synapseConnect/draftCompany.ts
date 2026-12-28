/**
 * The company a draft starts with. The account row's own company first. A card signup leaves it blank (the shared
 * free-account service stores '' at signup), but the company the visitor typed named the organization they manage
 * (orgService.registerManager), so that name is next. Not when the organization's name is only the person's own name:
 * registerManager names it after the person when no company was given, and managedOrgFor reports that as
 * has_real_name false. Pure and import-free, so intakeDraftDeps keeps loading the intake service lazily. Found live in Release 5 (prod-verify-R5-1.md item 6).
 */
export function draftCompany(accountCompany: string | null | undefined, org: { name: string; has_real_name: boolean } | null): string {
  const own = (accountCompany || '').trim();
  if (own) return own;
  return org && org.has_real_name ? org.name.trim() : '';
}
