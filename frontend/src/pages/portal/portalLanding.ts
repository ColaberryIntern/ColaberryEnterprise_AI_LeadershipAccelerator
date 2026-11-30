/**
 * Where a signed-in person lands when the link names no page (W45).
 *
 * Today is the home for every account, except an Enterprise Client: the person who booked the demo pilot
 * (account.org.is_enterprise_client, W48), and since EP1.7 anyone in a company whose client portal Ali has
 * opened (account.client_portal.enabled: invited colleagues included). They land on the client site, outside
 * the training; the training is one button away. A settings read that failed (null) lands on Today.
 */
export const CLIENT_HOME = '/ai-project';
export const DEFAULT_HOME = '/portal/today';

type LandingSettings = { account?: { org?: { is_enterprise_client?: boolean } | null; client_portal?: { enabled?: boolean } | null } } | null;

export function defaultLanding(settings: LandingSettings): string {
  const a = settings?.account;
  return a?.org?.is_enterprise_client || a?.client_portal?.enabled === true ? CLIENT_HOME : DEFAULT_HOME;
}
