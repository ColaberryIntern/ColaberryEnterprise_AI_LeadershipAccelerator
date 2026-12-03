import { LIBRARY_RULES } from './libraryCheck';
import { LibraryRefused } from './libraryRead';
import type { ShareInput } from './libraryTypes';

/**
 * The share contract the server enforces beside the safety check (SYNAPSE Tool Standard gaps G1 and G4, 2026-12-03,
 * CC-20261201-hn2n). Pure: no database, no network, no logging.
 *
 * Why it is not in libraryCheck.ts: that file is the line-for-line twin of the board's libcheck.js, and the intern
 * download carries libcheck.js, so the parity tests compare the two byte for byte. These rules are about what a share
 * must CONTAIN, not what it must not, so they live here and change nothing in the twin.
 *
 *   G1  The fields the board requires, required here too: a share sent another way can no longer arrive empty. A field
 *       that is only spaces or line breaks is missing. The board's list is libshareprep.js REQUIRED; a test compares
 *       the two by behavior (the board's formFields reports exactly these labels as missing).
 *   G4  One measure for a prompt's name, on both sides: trimmed, then 1 to limits.nameChars (80) Unicode code points
 *       (an emoji counts once, as the safety check already counts it), and one line: no control character (tab,
 *       newline included), no line or paragraph separator. A skill's name is judged by the safety check's team- pattern,
 *       which is already one line and at most 64 characters.
 *
 * A refusal names field LABELS only, never a field's text, so nothing the person typed is repeated back.
 * Failure: none of its own; a malformed share (no fields object) is refused as FieldsMissing, never thrown past.
 */

export const REQUIRED_FIELDS = {
  skill: ['description', 'howToUse', 'example', 'whyYouUseIt'],
  prompt: ['description', 'whyYouUseIt'],
} as const;

export const FIELD_LABELS: Record<string, string> = {
  description: 'Description', howToUse: 'How to use it', example: 'Example', whyYouUseIt: 'Why you use it', expectedOutput: 'Expected output',
};

const NAME_MAX = LIBRARY_RULES.limits.nameChars;
const NOT_ONE_LINE = /[\p{Cc}\p{Zl}\p{Zp}]/u;

/** The labels of the required fields that are missing or blank, in the form's order. */
export function missingFields(share: Pick<ShareInput, 'type' | 'fields'>): string[] {
  const required: readonly string[] = REQUIRED_FIELDS[share.type] ?? [];
  const fields = share.fields && typeof share.fields === 'object' ? share.fields : {};
  return required.filter((k) => typeof fields[k] !== 'string' || !fields[k].trim()).map((k) => FIELD_LABELS[k]);
}

/** Why a prompt's name is not allowed, or '' when it is. Skills: always '' here (the safety check judges them). */
export function promptNameProblem(type: string, rawName: string): string {
  if (type !== 'prompt') return '';
  const name = String(rawName ?? '').trim();
  if (!name) return 'A prompt needs a name.';
  if (NOT_ONE_LINE.test(name)) return 'A prompt name must be one line, with no tabs or line breaks.';
  if ([...name].length > NAME_MAX) return `A prompt name can be at most ${NAME_MAX} characters.`;
  return '';
}

/** Throws the refusal for the first problem (missing fields first), or returns when the share meets the contract. */
export function assertShareContract(share: ShareInput): void {
  const missing = missingFields(share);
  if (missing.length) throw new LibraryRefused('FieldsMissing', `Fill in: ${missing.join(', ')}.`, { missing: missing.length });
  const name = promptNameProblem(share.type, share.name);
  if (name) throw new LibraryRefused('NameInvalid', name);
}
