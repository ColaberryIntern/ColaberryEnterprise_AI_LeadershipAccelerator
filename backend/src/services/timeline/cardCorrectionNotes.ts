/**
 * cardCorrectionNotes - turn a completeness verdict into something a model can act on.
 *
 * WHY THIS EXISTS (RND-28)
 * `intelCardContent` retries a failed generation with double the token budget and a
 * byte-identical prompt. For a TRUNCATION that is the right remedy: the model ran out
 * of room, so give it more.
 *
 * For a STRUCTURE failure it is the wrong remedy, and production said so plainly. Over
 * 48 hours the pipeline logged 7 structure retries and 6 hard failures, every one of
 * them with `stop_reason: "stop"` and `failures: ["missing_marker:confidence"]`. The
 * model finished its own sentence and simply never wrote the footer. Doubling the
 * headroom answers a question nobody asked, and asking the identical question a second
 * time mostly gets the identical answer.
 *
 * So the retry stops being identical. This module names what was missing, in the words
 * the gate itself uses, and the loop appends it to the second attempt.
 *
 * WHY HERE AND NOT IN THE GENERATOR
 * The failure codes and their human labels are the GATE's knowledge. A code-to-text map
 * copied into the generator would be a second place to update every time a rule is added,
 * and the two would drift. `TYPE_REQUIRED_MARKERS` is imported rather than restated for
 * the same reason.
 *
 * WHAT IT DELIBERATELY DOES NOT DO
 * It does not rewrite the card, soften the gate, or let a failing card through. The gate
 * still decides, with exactly the same rules, on exactly the same number of attempts. All
 * that changes is whether the second attempt is told anything.
 */
import { TYPE_REQUIRED_MARKERS } from './cardCompletenessGate';

/**
 * Codes whose remedy is genuinely "more room", not "you left something out". These are
 * excluded because a correction note would be actively misleading: telling a model that
 * ran out of tokens to "add the footer" invites it to write the footer and drop the body.
 *
 * A mutation check found this guard is BELT AND BRACES today, not load-bearing: none of
 * these four has a static note or a prefix handler, so each would fall through to null
 * anyway. It stays because it is the explicit statement of the rule, and it becomes
 * load-bearing the moment anyone gives one of them an instruction. `cardCorrectionNotes`
 * tests pin exactly that condition, so the day it changes is a visible one rather than a
 * silent regression to a misleading retry.
 */
export const TRUNCATION_CODES: ReadonlySet<string> = new Set([
  'cut_off_mid_tag',
  'ends_mid_markup',
  'dangling_open_quote',
  'whitespace_derail',
]);

/** Fixed guidance for the structural codes that carry no per-type label. */
const STATIC_NOTES: Readonly<Record<string, string>> = {
  missing_body_html: 'the `body_html` field, which was empty or absent',
  body_text_too_short: 'a fuller `body_html` - what you returned had almost no readable text',
};

/** `unclosed_tag:ol` and `dangling_prose:the` carry their detail after the colon. */
function prefixedNote(code: string): string | null {
  if (code.startsWith('unclosed_tag:')) {
    const tag = code.slice('unclosed_tag:'.length);
    return `a closing </${tag}> for every <${tag}> you open`;
  }
  if (code.startsWith('dangling_prose:')) {
    const word = code.slice('dangling_prose:'.length);
    return `a finished final sentence - the body stopped on the word "${word}"`;
  }
  return null;
}

/**
 * The human phrase for one failure code, or null when the code has no actionable
 * instruction (a truncation, or a code added to the gate without one here).
 *
 * `type` selects the per-type marker table, so `missing_marker:confidence` resolves to
 * the same words the gate uses to describe it.
 */
export function noteForFailure(code: string, type?: string | null): string | null {
  if (TRUNCATION_CODES.has(code)) return null;
  if (STATIC_NOTES[code]) return STATIC_NOTES[code];

  const prefixed = prefixedNote(code);
  if (prefixed) return prefixed;

  if (code.startsWith('missing_marker:')) {
    const markers = (type && TYPE_REQUIRED_MARKERS[type]) || [];
    const hit = markers.find((m) => m.code === code);
    return hit ? hit.label : null;
  }

  return null;
}

/**
 * One corrective instruction covering every actionable failure, or null when none of
 * them is actionable - in which case the caller should retry unchanged rather than
 * send an empty scolding.
 *
 * Returning null for an all-truncation verdict is the point: that retry still wants
 * the bigger budget and nothing else.
 */
export function correctionNoteFor(failures: readonly string[], type?: string | null): string | null {
  const notes: string[] = [];
  for (const code of failures) {
    const note = noteForFailure(code, type);
    // De-duplicated, because two codes can map to the same instruction.
    if (note && !notes.includes(note)) notes.push(note);
  }
  if (!notes.length) return null;

  const list = notes.map((n) => `- ${n}`).join('\n');
  return [
    'Your previous attempt was rejected because the card was incomplete. It is missing:',
    list,
    '',
    'Return the WHOLE card again as strict JSON, with every field you sent before plus',
    'what is listed above. Do not shorten the body to make room.',
  ].join('\n');
}
