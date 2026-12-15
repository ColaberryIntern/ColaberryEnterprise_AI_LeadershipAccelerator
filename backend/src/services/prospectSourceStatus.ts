/**
 * Says whether a prospect search actually ran.
 *
 * An empty list is a real answer ("nobody matches"). A search that never ran is not.
 * Both used to come back as `people: []`, so a person or an agent read "the market is
 * empty" when nothing had been searched. Every prospect search result now carries this
 * status, and `people: []` only means "no matches" when `source_status` is `ok`.
 *
 * Handled here: the list import being switched off, and the credit guard refusing.
 * Not handled here: an upstream API error, which searchPeople still throws.
 */

export const PROSPECT_UNAVAILABLE_REASONS = {
  LIST_IMPORT_OFF: 'list_import_off',
  CREDIT_LIMIT: 'credit_limit_reached',
  CREDIT_COUNTER: 'credit_counter_unavailable',
  SOURCE_ERROR: 'source_error',
} as const;

export type ProspectUnavailableReason =
  (typeof PROSPECT_UNAVAILABLE_REASONS)[keyof typeof PROSPECT_UNAVAILABLE_REASONS];

export interface ProspectSourceStatus {
  source_status: 'ok' | 'unavailable';
  unavailable_reason: ProspectUnavailableReason | null;
  unavailable_message: string | null;
}

const MESSAGES: Record<ProspectUnavailableReason, string> = {
  list_import_off: 'Source unavailable: list import switched off',
  credit_limit_reached: 'Source unavailable: search credit limit reached',
  credit_counter_unavailable: 'Source unavailable: search credit counter could not be read',
  source_error: 'Source unavailable: the prospect source did not respond normally',
};

export function sourceOk(): ProspectSourceStatus {
  return { source_status: 'ok', unavailable_reason: null, unavailable_message: null };
}

export function sourceUnavailable(reason: ProspectUnavailableReason): ProspectSourceStatus {
  return {
    source_status: 'unavailable',
    unavailable_reason: reason,
    unavailable_message: MESSAGES[reason],
  };
}

/** Only the status fields, for copying a search's status onto a larger response. */
export function pickSourceStatus(from: ProspectSourceStatus): ProspectSourceStatus {
  return {
    source_status: from.source_status,
    unavailable_reason: from.unavailable_reason,
    unavailable_message: from.unavailable_message,
  };
}
