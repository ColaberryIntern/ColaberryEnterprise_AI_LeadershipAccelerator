/** Labels and times for the flyer jobs admin page (FJ1). Times are shown in Central, as every admin page does. */
const PLACES: Record<string, string> = {
  coffee_shop: 'Coffee shop', library: 'Library', grocery: 'Grocery', gym: 'Gym', community_center: 'Community center',
  auto_parts: 'Auto parts store', shipping: 'Shipping or print shop', coworking: 'Coworking space', laundromat: 'Laundromat', apartment_lobby: 'Apartment lobby', other: 'Other',
};
export const placeLabel = (key: string | null): string => (key ? PLACES[key] ?? key : '');

export const REJECT_LABELS: Record<string, string> = {
  missing_photo: 'No photo', missing_gps: 'No location', outside_area: 'Outside the job area', too_close: 'Within 150 m of another drop',
};

/** What the admin sees for a job's status. "complete" means every card is resolved, so the next step is payment. */
export function statusLabel(j: { status: string; verified: number; total: number }): string {
  if (j.status === 'paid') return 'Paid';
  if (j.status !== 'complete') return 'Open';
  return j.verified === j.total ? 'Ready for payment' : 'Finished, check the skipped cards';
}

export const dollars = (cents: number | null): string => (cents === null ? '' : `$${(cents / 100).toFixed(cents % 100 ? 2 : 0)}`);

export const outcomeLabel = (o: string): string => ({ verified: 'Verified', rejected: 'Rejected', skipped: 'Skipped' } as Record<string, string>)[o] ?? o;

export function centralTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString('en-US', { timeZone: 'America/Chicago', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}
