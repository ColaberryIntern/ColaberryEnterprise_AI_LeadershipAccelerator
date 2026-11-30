/**
 * AB2.3: redaction for call transcripts shown in the console. Speech-to-text writes phone numbers in many
 * shapes ("214 555 0187", "21 45 55 01 87", "2 1 4 5 5 5...", "555-0187", "214-555-0187x12", "two one four
 * five five five ..."), so the strict 3-3-4 pattern used for vendor configs (migration/privateCapture.ts)
 * is not enough here.
 *
 * Rule: any run of tokens that are digits or spelled digits (zero/oh..nine), joined only by spaces,
 * dashes, dots, commas, slashes, parentheses or a plus, that holds SEVEN OR MORE digits in total, becomes
 * <phone>. That is deliberately broad: a long date or a large amount in a transcript is blanked too, the
 * safe direction for a page that must never show a phone number. Emails, links and key-like strings then
 * go through the shared redactText.
 */
import { redactText } from '../migration/privateCapture';

const WORD = 'zero|oh|one|two|three|four|five|six|seven|eight|nine';
const TOKEN = `(?:\\d+|\\b(?:${WORD})\\b)`;
const SEP = '[\\s.,/()+\\-]*';
const RUN = new RegExp(`\\+?\\(?${TOKEN}(?:${SEP}${TOKEN})*`, 'gi');
const SPELLED = new RegExp(`\\b(?:${WORD})\\b`, 'gi');

/** Digits in a run: each numeral counts its digits, each spelled digit counts one. Pure. */
function digitCount(run: string): number {
  return (run.match(/\d/g)?.length ?? 0) + (run.match(SPELLED)?.length ?? 0);
}

export const MIN_PHONE_DIGITS = 7;

export function redactTranscript(text: string): string {
  const numbersOut = text.replace(RUN, (run) => (digitCount(run) >= MIN_PHONE_DIGITS ? '<phone>' : run));
  return redactText(numbersOut);
}
