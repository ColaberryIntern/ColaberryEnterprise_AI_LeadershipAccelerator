/**
 * The one auto-fix the auto-approver accepts as clean: "!" swapped for ".".
 *
 * WHY THIS ONE AND NO OTHER. Auto-approve sends only drafts its quality gate had nothing to say
 * about, because an auto-fix usually means the first draft was wrong in a way a person should
 * see. The exclamation repair is the exception: there is exactly one compliant form of a sentence
 * ending in "!", the repair runs BEFORE every later screen (so the repaired bytes are what gets
 * checked, stored and sent), and it changes punctuation only. Measured 2026-12-28/29, it was the
 * ONLY auto-fix on 47 of 104 Explorer drafts, which held the auto lane to 27 sends against a cap
 * of 50. Ali chose (2026-12-29, option A) to accept it as clean. Every other auto-fix (a link
 * rewrite, a subject-label strip) still waits for a person.
 *
 * The renderer writes the note through `exclamationFixNote` and the auto-approver reads it
 * through `isExclamationFixNote`, so the wording cannot drift between the two.
 */

const NOTE = /^replaced [1-9]\d* exclamation mark\(s\) with a period \(brand voice v1\)$/;

/** The auto_fixed entry the Explorer renderer records for an exclamation repair. */
export function exclamationFixNote(repaired: number): string {
  return `replaced ${repaired} exclamation mark(s) with a period (brand voice v1)`;
}

/** True only for exactly that note, as a string. */
export function isExclamationFixNote(note: unknown): boolean {
  return typeof note === 'string' && NOTE.test(note);
}
