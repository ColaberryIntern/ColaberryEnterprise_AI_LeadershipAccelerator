import type { PublishPayload } from './socialProviderAdapter';
import { assemblePostText } from './postText';

/**
 * xText - what an X post says and whether X will accept it. Pure: no I/O.
 *
 * X does not count characters the way `string.length` does (twitter-text v3 "weighted length"):
 *   - every URL counts as 23, whatever its real length (X wraps it in t.co);
 *   - code points in the Latin, punctuation and general-symbol ranges below weigh 1;
 *   - everything else (CJK, most emoji) weighs 2.
 * The limit is 280. Counting `.length` would refuse a long tracked link X would accept, and
 * accept a line of emoji X would refuse - after approval, at publish time.
 *
 * Emoji ZWJ sequences count each code point here, where X counts the whole sequence once; that
 * errs toward refusing, which is the safe direction.
 */

export const X_MAX_WEIGHTED = 280;
export const X_URL_WEIGHT = 23;
export const X_POLL_OPTION_MAX = 25;
export const X_POLL_MAX_MINUTES = 7 * 24 * 60;

const URL_RE = /https?:\/\/[^\s]+/g;
/** Code point ranges that weigh 1 (twitter-text v3 config). */
const LIGHT: ReadonlyArray<[number, number]> = [[0, 4351], [8192, 8205], [8208, 8223], [8242, 8247]];

function weightOf(cp: number): number {
  return LIGHT.some(([lo, hi]) => cp >= lo && cp <= hi) ? 1 : 2;
}

export function xWeightedLength(text: string): number {
  let total = 0;
  const withoutUrls = text.replace(URL_RE, () => { total += X_URL_WEIGHT; return ''; });
  for (const ch of withoutUrls) total += weightOf(ch.codePointAt(0)!);
  return total;
}

/** The post text: copy + tracked link + disclosure; a poll with no copy posts its question. */
export function xPostText(content: Pick<PublishPayload, 'text' | 'linkUrl' | 'disclosureText' | 'poll'>): string {
  const assembled = assemblePostText(content).trim();
  if (assembled === '' && content.poll) return content.poll.question.trim();
  return assembled;
}

/** Every reason X would refuse this poll. Empty when sendable. */
export function xPollProblems(poll: NonNullable<PublishPayload['poll']>): string[] {
  const reasons: string[] = [];
  if (poll.options.length < 2 || poll.options.length > 4) reasons.push(`An X poll has 2 to 4 options; this one has ${poll.options.length}.`);
  for (const o of poll.options) {
    if (o.trim() === '') reasons.push('X poll options cannot be empty.');
    else if (o.length > X_POLL_OPTION_MAX) reasons.push(`X poll options are at most ${X_POLL_OPTION_MAX} characters; "${o.slice(0, 30)}" is ${o.length}.`);
  }
  const minutes = poll.durationDays * 24 * 60;
  if (!Number.isFinite(minutes) || minutes < 5 || minutes > X_POLL_MAX_MINUTES) {
    reasons.push(`An X poll runs 5 minutes to 7 days; this one is ${poll.durationDays} day(s).`);
  }
  return reasons;
}
