import type { BuzzResult } from '../shorts/buzzCheck';

/**
 * Buzz watch rules (Basecamp WL9.2, process-map opportunity 4). Pure. A trend Short passes its buzz
 * check when it is planned (Tue/Wed), but posts days later (Thu to Mon); for Ep 2 the B and C stories
 * were rechecked by hand before Friday and Saturday. A watch re-runs the check every night until the
 * Short's post date, and a pass that turns into a fail is worth one email.
 */
export const SLOTS = ['A', 'B', 'C', 'D'] as const;
export type Slot = typeof SLOTS[number];
export const MAX_ACTIVE_WATCHES = 10;
export const ZONE = 'America/Chicago';

export interface Watch {
  id: string; slot: Slot; topic: string; names: string[]; queries: string[]; post_on: string;
  last_checked_on: string | null; last_pass: boolean | null; last_reason: string | null; last_result: BuzzResult | null; alerted_on: string | null;
}

/** The calendar date in Central time, YYYY-MM-DD: the watch's day, whatever the server clock's zone. */
export function centralDate(now: Date): string {
  const p = new Intl.DateTimeFormat('en-CA', { timeZone: ZONE, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now);
  const get = (t: string) => p.find((x) => x.type === t)?.value;
  return `${get('year')}-${get('month')}-${get('day')}`;
}

/** Checked tonight only if the Short has not posted yet (the post day itself still counts) and tonight's run has not checked it. */
export function isDue(w: Pick<Watch, 'post_on' | 'last_checked_on'>, today: string): boolean {
  return w.post_on >= today && w.last_checked_on !== today;
}

export type Change = 'first' | 'held' | 'dropped' | 'recovered' | 'still_failing';
export function changeOf(previous: boolean | null, now: boolean): Change {
  if (previous === null) return 'first';
  if (previous && now) return 'held';
  if (previous && !now) return 'dropped';
  return now ? 'recovered' : 'still_failing';
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** The one alert email for a dropped watch: what changed, the new numbers, and the old proof. Plain and short. */
export function dropAlert(w: Watch, now: BuzzResult): { subject: string; html: string } {
  const old = w.last_result;
  const links = (r: BuzzResult | null) => (r ? [...r.topic.proof, ...r.likeOurs.proof].slice(0, 4) : [])
    .map((v) => `<li><a href="${esc(v.url)}">${esc(v.title)}</a>, ${v.views === null ? 'views hidden' : `${v.views.toLocaleString('en-US')} views`}</li>`).join('');
  return {
    subject: `Buzz watch: Short ${w.slot} "${w.topic}" no longer passes`,
    html: `<p>Short ${w.slot} ("${esc(w.topic)}") posts on ${w.post_on}. It passed its buzz check before, and tonight it did not.</p>`
      + `<p><strong>Tonight:</strong> ${esc(now.reason)} Topic: ${now.topic.meeting} of 3. Jokes like ours: ${now.likeOurs.meeting} of 3.</p>`
      + (old ? `<p><strong>Before (${w.last_checked_on}):</strong> ${esc(old.reason)}</p><ul>${links(old)}</ul>` : '')
      + '<p>Decide whether it still posts as planned. The watch keeps checking each night until the post date.</p>',
  };
}
