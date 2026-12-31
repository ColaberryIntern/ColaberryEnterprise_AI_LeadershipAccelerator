/** Labels and times for the flyer jobs admin page (FJ1). Times are shown in Central, as every admin page does. */
const PLACES: Record<string, string> = {
  coffee_shop: 'Coffee shop', library: 'Library', grocery: 'Grocery', gym: 'Gym', community_center: 'Community center',
  laundromat: 'Laundromat', apartment_lobby: 'Apartment lobby', other: 'Other',
};
export const placeLabel = (key: string | null): string => (key ? PLACES[key] ?? key : '');

export const REJECT_LABELS: Record<string, string> = {
  missing_photo: 'No photo', missing_gps: 'No location', outside_area: 'Outside the job area', too_close: 'Within 150 m of another drop',
};

export const outcomeLabel = (o: string): string => ({ verified: 'Verified', rejected: 'Rejected', skipped: 'Skipped' } as Record<string, string>)[o] ?? o;

export function centralTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString('en-US', { timeZone: 'America/Chicago', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}
