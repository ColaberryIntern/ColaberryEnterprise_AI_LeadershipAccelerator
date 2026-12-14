import { QueryTypes } from 'sequelize';
import { sequelize } from '../config/database';

/**
 * One sentence in the live sales KB still described a fixed cohort.
 *
 * The "How do I enroll or sign up?" entry in `cora_kb_entries` ends "Enrollment for the current
 * cohort is open now." That reads as a cohort with an enrollment window, while the same KB's
 * format entry says the program enrolls year-round in monthly batches with no start date to miss.
 * The sales agent demo and the Sales Hub read this KB directly (`/api/v1/knowledge/sales`), so
 * the contradiction reached reps' answers (board request dee9e4c7, Dec 2026).
 *
 * WHY AT BOOT. The row was edited in production after the seed ran (the seed's own text differs),
 * so changing the seed alone would fix nothing that is live. Like every `ensure*` module this
 * converges on the next deploy and is a no-op afterwards: the UPDATE matches only rows that still
 * contain the old sentence, and the new sentence does not contain it.
 *
 * SAFETY. Exact-substring replace on one column of one table, so a staff edit to the rest of the
 * answer survives. The ids and the old values are logged so the change can be reversed by hand.
 * A failure is logged, never thrown: KB copy must never stop the API booting.
 */

export const OLD_ENROLLMENT_SENTENCE = 'Enrollment for the current cohort is open now.';

/** Mirrors the format entry: batch = the month you join, oriented the first Monday of the next month. */
export const NEW_ENROLLMENT_SENTENCE =
  'Enrollment is open year-round, so there is no cohort start date to wait for. You join the batch for the month you enroll in, and your batch is oriented together on the first Monday of the following month.';

/** Pure: the same transform the SQL applies. */
export function fixEnrollmentCopy(answer: string): string {
  return answer.split(OLD_ENROLLMENT_SENTENCE).join(NEW_ENROLLMENT_SENTENCE);
}

export const UPDATE_SQL = `
  UPDATE cora_kb_entries
     SET answer_template = REPLACE(answer_template, :oldSentence, :newSentence),
         updated_at = NOW()
   WHERE POSITION(:oldSentence IN answer_template) > 0
  RETURNING id`;

export interface EnrollmentCopyOutcome { rows: number; ids: string[]; error?: string }

export async function ensureSalesKbEnrollmentCopy(): Promise<EnrollmentCopyOutcome> {
  try {
    const before = (await sequelize.query<{ id: string; answer_template: string }>(
      'SELECT id::text AS id, answer_template FROM cora_kb_entries WHERE POSITION(:oldSentence IN answer_template) > 0',
      { replacements: { oldSentence: OLD_ENROLLMENT_SENTENCE }, type: QueryTypes.SELECT },
    )) as { id: string; answer_template: string }[];
    if (before.length === 0) return { rows: 0, ids: [] };

    await sequelize.query(UPDATE_SQL, {
      replacements: { oldSentence: OLD_ENROLLMENT_SENTENCE, newSentence: NEW_ENROLLMENT_SENTENCE },
    });
    const ids = before.map((r) => r.id);
    console.log(JSON.stringify({
      level: 'info', service: 'backend', event: 'sales_kb_enrollment_copy_fixed', outcome: 'success',
      context: { rows: ids.length, ids, old_values: before.map((r) => r.answer_template) },
    }));
    return { rows: ids.length, ids };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(JSON.stringify({
      level: 'error', service: 'backend', event: 'sales_kb_enrollment_copy_failed', outcome: 'failure',
      error_class: err instanceof Error ? err.constructor.name : 'UnknownError', message,
    }));
    return { rows: 0, ids: [], error: message };
  }
}
