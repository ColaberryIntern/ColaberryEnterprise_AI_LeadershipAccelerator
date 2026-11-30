/**
 * AB2.3: redaction for call transcripts shown in the console. Speech-to-text writes phone numbers in many
 * shapes ("214 555 0187", "21 45 55 01 87", "2 1 4 5 5 5...", "555-0187", "214-555-0187x12", "two one four
 * five five five ...", "214 um 555 uh 0187", "double five", "O" for zero, a number split across two caller
 * lines), so the strict 3-3-4 pattern used for vendor configs (migration/privateCapture.ts) is not enough.
 *
 * Rule: any run of tokens that are digits, spelled digits (zero/oh..nine), "double"/"triple" + digit, or a
 * letter O beside digits, joined only by separators (space, dash of any kind, dot, comma, slash, colon,
 * underscore, pipe, parentheses, plus), short fillers (and, um, uh, er, then) or a line break into the next
 * CALLER line, that holds SEVEN OR MORE digits in total, becomes <phone>. Text is NFKC-normalized first, so
 * full-width digits count. Deliberately broad: a long date or a large amount is blanked too, the safe
 * direction for a page that must never show a phone number. Emails, links and key-like strings then go
 * through the shared redactText.
 *
 * Known limit (documented, tested as such): tens words ("five fifty five") are not counted as digits.
 */
import { redactText } from '../migration/privateCapture';

const WORD = 'zero|oh|one|two|three|four|five|six|seven|eight|nine';
const DIGITISH = `(?:\\d+|(?:double|triple)\\s+(?:\\d|${WORD})|\\b(?:${WORD})\\b|[oO](?=[\\s\\d\\-./]*\\d)|(?<=\\d[\\s\\-./]*)[oO])`;
const FILLER = '(?:\\b(?:and|um|uh|er|then)\\b)';
const CALLER_BREAK = '(?:\\r?\\n\\s*(?:caller|customer|user|lead)\\s*:\\s*)';
const SEP = `(?:[\\s.,/:_|()+\\-\\u2010-\\u2015]|${FILLER}|${CALLER_BREAK})*`;
const RUN = new RegExp(`\\+?\\(?${DIGITISH}(?:${SEP}${DIGITISH})*`, 'gi');
const SPELLED = new RegExp(`\\b(?:${WORD})\\b`, 'gi');

/** Digits in a run: numerals count each digit, spelled digits one, double/triple 2/3, a letter O one. Pure. */
function digitCount(run: string): number {
  const multi = [...run.matchAll(/\b(double|triple)\s+(\d|[a-z]+)/gi)].reduce((n, m) => n + (m[1].toLowerCase() === 'double' ? 1 : 2), 0);
  const letterO = (run.match(/(?<![a-z])[oO](?![a-z])/g)?.length ?? 0);
  return (run.match(/\d/g)?.length ?? 0) + (run.match(SPELLED)?.length ?? 0) + multi + letterO;
}

export const MIN_PHONE_DIGITS = 7;

export function redactTranscript(text: string): string {
  const numbersOut = text.normalize('NFKC').replace(RUN, (run) => {
    if (digitCount(run) < MIN_PHONE_DIGITS) return run;
    // a run that crossed into the next caller line keeps that line's label, so the turns stay readable
    const label = run.match(new RegExp(CALLER_BREAK, 'i'));
    return label ? `<phone>${label[0].replace(/\s*$/, ' ')}` : '<phone>';
  });
  return redactText(numbersOut);
}
