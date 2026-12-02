/**
 * Fact guard for AI-written Open House emails (RND-9, 2026-12-02).
 *
 * WHY. The Open House Follow-up (Maya) catch_up email is rewritten by the AI at send time. Its notes
 * said "The next Open House: Thursday, December 3 at 6:30 PM CST", and the AI wrote "Our next Open
 * House is scheduled for December 1, 2026" in up to 149 of 206 sends from Nov 25. Most follow-ups also
 * ended with an AI sign-off ("The Colaberry Enterprise AI team") above Maya's own signature, which the
 * campaign wrapper adds. The existing screens (screenMayaCopy, screenEventReminderCopy) check price,
 * offer and no-cost words, placeholders and links, but not dates or sign-offs.
 *
 * WHAT. Pure functions, no I/O:
 *   - a month-day date in the draft (e.g. "December 1", "Dec. 3rd", "12/1") must appear somewhere in the
 *     facts the AI was given (its notes, the event time, the content piece, the step goal, the approved
 *     fixed copy). A date the facts never mention is invented, so the draft is rejected;
 *   - a "Colaberry ... team" sign-off in the closing of the draft is rejected (the wrapper signs as Maya).
 * A rejected draft is never sent: the caller keeps the step's approved fixed copy, as the screens
 * already do for any other problem. Years and weekdays are not checked; month-day is what went wrong.
 *
 * Failure mode: false positives only cost personalization (the approved copy goes instead); a false
 * negative is the original bug. So the matcher is deliberately broad and the facts deliberately wide.
 */

const MONTHS: Array<[RegExp, number]> = [
  [/^jan(uary)?$/i, 1], [/^feb(ruary)?$/i, 2], [/^mar(ch)?$/i, 3], [/^apr(il)?$/i, 4], [/^may$/i, 5], [/^june?$/i, 6],
  [/^july?$/i, 7], [/^aug(ust)?$/i, 8], [/^sept?(ember)?$/i, 9], [/^oct(ober)?$/i, 10], [/^nov(ember)?$/i, 11], [/^dec(ember)?$/i, 12],
];
const MONTH_WORD = '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
const NAMED_DATE = new RegExp(`\\b${MONTH_WORD}\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b`, 'gi');
const NUMERIC_DATE = /\b(1[0-2]|0?[1-9])\/(3[01]|[12]\d|0?[1-9])\b/g;
const MONTH_NAMES = ['', 'January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** Plain text from paragraph HTML, entities decoded enough for matching. */
export function plainText(html: string): string {
  return String(html || '')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n').replace(/<\/(p|div|li|tr|h\d)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&#39;|&rsquo;/g, "'").replace(/&ldquo;|&rdquo;|&quot;/g, '"')
    .replace(/[ \t]+/g, ' ');
}

function monthNumber(word: string): number {
  const w = word.replace(/\.$/, '');
  const hit = MONTHS.find(([re]) => re.test(w));
  return hit ? hit[1] : 0;
}

/** Every month-day date in a text, normalized to "M-D" (e.g. "12-3"). Invalid days are ignored. */
export function datesIn(text: string): Set<string> {
  const out = new Set<string>();
  const t = plainText(text);
  for (const m of t.matchAll(NAMED_DATE)) {
    const mo = monthNumber(m[1]); const d = Number(m[2]);
    if (mo && d >= 1 && d <= 31) out.add(`${mo}-${d}`);
  }
  for (const m of t.matchAll(NUMERIC_DATE)) out.add(`${Number(m[1])}-${Number(m[2])}`);
  return out;
}

/** Dates the draft states that no fact mentions, as readable labels ("December 1"). Empty = fine. */
export function inventedDates(draft: string, facts: Array<string | null | undefined>): string[] {
  const allowed = new Set<string>();
  for (const f of facts) for (const d of datesIn(String(f || ''))) allowed.add(d);
  const bad: string[] = [];
  for (const d of datesIn(draft)) {
    if (allowed.has(d)) continue;
    const [mo, day] = d.split('-').map(Number);
    bad.push(`${MONTH_NAMES[mo]} ${day}`);
  }
  return bad;
}

/** A line that is only a Colaberry-team signature, e.g. "The Colaberry Enterprise AI team". */
const TEAM_LINE = /^\s*(?:(?:best|warm|kind)?\s*regards,?|best,?|sincerely,?|cheers,?|thanks,?)?\s*(?:the\s+)?colaberry(?:\s+enterprise)?(?:\s+ai)?\s+team[.!]?\s*$/im;

/**
 * True when the draft signs off as a Colaberry team (Maya's signature is added separately). Matched as a
 * line of its own anywhere, not only at the very end: the stored body can carry the wrapper's signature
 * and footer after the AI's own sign-off, which is how the backtest showed it (0 of ~168 caught at the tail).
 */
export function hasTeamSignoff(draft: string): boolean {
  return TEAM_LINE.test(plainText(draft));
}

/** All fact problems for an AI draft, in the screens' wording. Empty = the draft may be sent. */
export function eventCopyFactProblems(draft: { subject?: string | null; body?: string | null }, facts: Array<string | null | undefined>): string[] {
  const problems: string[] = [];
  const text = `${draft.subject || ''}\n${draft.body || ''}`;
  const invented = inventedDates(text, facts);
  if (invented.length) problems.push(`states a date the facts do not mention (${invented.join(', ')})`);
  if (hasTeamSignoff(draft.body || '')) problems.push('signs off as a team (Maya\'s signature is added separately)');
  return problems;
}
