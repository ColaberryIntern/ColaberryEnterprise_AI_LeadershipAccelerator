/**
 * Visitors from the Split the Work page (BE7.2). Its two doors add `from=split-the-work` to the address; only those visitors
 * are asked what brought them, so everyone else's form is unchanged. The keys match HEARD_FROM on the server, which ignores
 * any other value.
 */
export const HEARD_FROM_CHOICES: ReadonlyArray<{ value: string; label: string }> = [
  { value: 'linkedin', label: 'LinkedIn' },
  { value: 'youtube', label: 'YouTube' },
  { value: 'event', label: 'An event' },
  { value: 'referral', label: 'Someone told me' },
  { value: 'other', label: 'Something else' },
];

export function fromBrandPage(search: string = window.location.search): boolean {
  return new URLSearchParams(search).get('from') === 'split-the-work';
}
