/**
 * Time formatting for the outbound approval surfaces.
 *
 * Lives in its own module because the detail panel was lifted out of `AgentOutboundTab.tsx`
 * (2026-12-04) and both halves print the same timestamps. Ali's standing rule is that every
 * time in the admin app is Central with the zone written out, so a second copy of this function
 * in the other file is a drift risk rather than a convenience: one of the two would eventually
 * be "fixed" to the browser's local zone and nobody would notice until a reviewer read an
 * expiry an hour off.
 */

/** A stored timestamp as the reviewer reads it: Central, with the zone named. */
export function when(iso: string | null): string {
  if (!iso) return '-';
  return `${new Date(iso).toLocaleString('en-US', { timeZone: 'America/Chicago' })} CT`;
}

/** Days from now, floored. Negative means it already expired and is no longer sendable. */
export function daysLeft(iso: string): number {
  return Math.floor((new Date(iso).getTime() - Date.now()) / 86400000);
}
