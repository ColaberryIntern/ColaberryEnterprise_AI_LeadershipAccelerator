/**
 * Recap nudge rules (WL1.4, Ali 2026-12-10). Pure: no database, no mail, no clock.
 *
 * WHY THIS EXISTS. The recap is the only message a Weekly Live guest ever gets from us, and it
 * carries the next episode's link. On 2026-12-10 the production tables showed 80 people checked in
 * across four classes since 2026-11-23 and `weekly_live_recap_sends` held zero rows: the engine was
 * complete, two recaps were drafted, and nobody had pressed send. Nothing watched for that, so the
 * silence was invisible. This is the watcher.
 *
 * WHAT COUNTS AS UNSENT. A class needs chasing when it happened at least a day ago, somebody
 * actually checked in, and no recap email has reached anyone. A drafted-but-unsent recap and a class
 * with no draft at all are the same loss to the guest, so both are reported; the email says which is
 * which, because the work left is different.
 *
 * WHY IT STOPS. A reminder that never stops gets filtered. Each class is chased at most
 * MAX_NUDGES times, never twice within MIN_DAYS_BETWEEN days, and never once it is older than
 * STOP_AFTER_DAYS, by which point sending a recap is its own decision rather than a backlog item.
 * With the defaults that is the morning after the class, then day 3 and day 5, then silence. The
 * job runs at 08:00 Central, so the first chase lands about 13 hours after an evening class.
 */

/** A class is only chased once it is at least this many calendar days old, so tonight's class is never on tomorrow morning's list twice. */
export const NUDGE_AFTER_DAYS = 1;
/** Chase a given class at most this many times, ever. */
export const MAX_NUDGES = 3;
/** Never chase the same class twice inside this many days. */
export const MIN_DAYS_BETWEEN = 2;
/** Past this age a class drops off the list: sending a recap this late is a decision, not a backlog. */
export const STOP_AFTER_DAYS = 14;

export class RecapNudgeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ValidationError';
  }
}

/** One class with no recap delivered. `nudges` and `lastNudgedOn` describe what this watcher has already said about it. */
export interface UnsentClass {
  sessionId: string;
  /** Class date, YYYY-MM-DD. */
  date: string;
  title: string;
  /** People who scanned in. The recap would go to exactly these. */
  attendees: number;
  /** True when a recap has been written and is waiting on the send button. */
  drafted: boolean;
  nudges: number;
  /** YYYY-MM-DD of the most recent nudge, or null when never chased. */
  lastNudgedOn: string | null;
}

export type SkipReason = 'too_new' | 'too_old' | 'nobody_attended' | 'enough_nudges' | 'nudged_recently';

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Whole days from one calendar date to another. Positive when `toDate` is later. */
export function daysBetween(fromDate: string, toDate: string): number {
  for (const d of [fromDate, toDate]) {
    if (!DATE.test(d)) throw new RecapNudgeError(`a date must be YYYY-MM-DD, got ${JSON.stringify(d)}`);
  }
  const a = Date.parse(`${fromDate}T00:00:00Z`);
  const b = Date.parse(`${toDate}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) throw new RecapNudgeError(`a date must be a real calendar date, got ${fromDate} to ${toDate}`);
  return Math.round((b - a) / 86_400_000);
}

/**
 * Why this class is not being chased tonight, or null when it is due.
 * Returned as a reason rather than a boolean so the run log can say what it passed over and why.
 */
export function skipReason(c: UnsentClass, today: string): SkipReason | null {
  const age = daysBetween(c.date, today);
  if (age < NUDGE_AFTER_DAYS) return 'too_new';
  if (age > STOP_AFTER_DAYS) return 'too_old';
  // Zero attendees means there is nobody to email. It also drops staff dry runs and viewer tests,
  // which is why there is no separate test-session rule here.
  if (c.attendees < 1) return 'nobody_attended';
  if (c.nudges >= MAX_NUDGES) return 'enough_nudges';
  if (c.lastNudgedOn !== null && daysBetween(c.lastNudgedOn, today) < MIN_DAYS_BETWEEN) return 'nudged_recently';
  return null;
}

export function isDue(c: UnsentClass, today: string): boolean {
  return skipReason(c, today) === null;
}

/** Oldest class first: the one closest to dropping off the list is the one to act on. */
export function dueClasses(classes: UnsentClass[], today: string): UnsentClass[] {
  return classes.filter((c) => isDue(c, today)).sort((a, b) => a.date.localeCompare(b.date) || a.sessionId.localeCompare(b.sessionId));
}

const esc = (s: string) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/**
 * The one email. Leads with how many people are waiting, because that is the cost of the silence,
 * then one line per class saying what is left to do and linking straight to its Studio page.
 *
 * `studioUrl` takes a session id and returns the page that holds its recap.
 */
export function nudgeEmail(due: UnsentClass[], today: string, studioUrl: (sessionId: string) => string): { subject: string; html: string; text: string } {
  if (due.length === 0) throw new RecapNudgeError('nudgeEmail needs at least one class; an empty run sends nothing');
  const waiting = due.reduce((n, c) => n + c.attendees, 0);
  const subject = due.length === 1
    ? `1 Weekly Live recap is still unsent, ${plural(waiting, 'person', 'people')} waiting`
    : `${due.length} Weekly Live recaps are still unsent, ${plural(waiting, 'person', 'people')} waiting`;

  const rows = due.map((c) => {
    const age = daysBetween(c.date, today);
    const left = c.drafted ? 'Written and waiting on the send button.' : 'No recap written yet.';
    const chases = MAX_NUDGES - c.nudges;
    const last = chases <= 1 ? ' This is the last reminder for this class.' : '';
    return `<li style="margin-bottom:10px"><strong>${esc(c.date)}, ${esc(c.title)}</strong><br>`
      + `${plural(c.attendees, 'person', 'people')} checked in. ${plural(age, 'day', 'days')} ago. ${esc(left)}${last}<br>`
      + `<a href="${esc(studioUrl(c.sessionId))}">Open this class in Studio</a></li>`;
  }).join('');

  const textRows = due.map((c) => {
    const age = daysBetween(c.date, today);
    return `- ${c.date}, ${c.title}: ${plural(c.attendees, 'person', 'people')} checked in, ${plural(age, 'day', 'days')} ago, `
      + `${c.drafted ? 'written and waiting on send' : 'no recap written yet'}. ${studioUrl(c.sessionId)}`;
  }).join('\n');

  const lead = due.length === 1
    ? 'One Weekly Live class has had no recap delivered.'
    : `${due.length} Weekly Live classes have had no recap delivered.`;
  const close = 'The recap is the only email these guests get from us, and it carries the next class link. '
    + `Each class is listed at most ${MAX_NUDGES} times, then this stops.`;

  return {
    subject,
    html: `<p>${lead} ${plural(waiting, 'person', 'people')} gave us an email address at the door and ${waiting === 1 ? 'has' : 'have'} heard nothing back.</p><ul>${rows}</ul><p>${close}</p>`,
    text: `${lead} ${plural(waiting, 'person', 'people')} gave us an email address at the door and ${waiting === 1 ? 'has' : 'have'} heard nothing back.\n\n${textRows}\n\n${close}`,
  };
}
