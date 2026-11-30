/**
 * Where a signed-in person lands when the link names no page (W45).
 *
 * Today is the home for every account, except an Enterprise Client (someone who booked a demo
 * pilot): they land on their build dashboard, and the training is one click away in the menu.
 * A settings read that failed (null) lands on Today, the safe default.
 */
export const CLIENT_HOME = '/portal/client';
export const DEFAULT_HOME = '/portal/today';

export function defaultLanding(settings: { account?: { org?: { is_enterprise_client?: boolean } | null } } | null): string {
  return settings?.account?.org?.is_enterprise_client ? CLIENT_HOME : DEFAULT_HOME;
}
