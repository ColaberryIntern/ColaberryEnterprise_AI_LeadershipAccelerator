/**
 * Central-time calendar days and Mon-Fri working-day arithmetic. PURE, no I/O.
 *
 * One copy, shared by the marketplace ticket due dates (services/marketplace/marketplaceTicket.ts) and the owner due date
 * of an approved change request (services/board/requestOwner.ts, CC-20261212-knae), so the two cannot drift apart.
 */

/** YYYY-MM-DD in Central time. */
export function centralDay(d: Date): string {
  return d.toLocaleDateString('en-CA', { timeZone: 'America/Chicago' });
}

export const atNoon = (day: string): Date => new Date(`${day}T12:00:00Z`);
export const isWeekend = (d: Date): boolean => d.getUTCDay() === 0 || d.getUTCDay() === 6;

/** `n` working days after `day` (Mon-Fri); n = 0 gives `day` itself, moved forward off a weekend. */
export function addWorkdays(day: string, n: number): string {
  const d = atNoon(day);
  while (isWeekend(d)) d.setUTCDate(d.getUTCDate() + 1);
  for (let left = n; left > 0;) { d.setUTCDate(d.getUTCDate() + 1); if (!isWeekend(d)) left -= 1; }
  return d.toISOString().slice(0, 10);
}
