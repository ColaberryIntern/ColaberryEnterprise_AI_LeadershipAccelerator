/**
 * Feedback and issues (EP2.5), the pieces staff and client code share: the refusal class (its status is the HTTP
 * status) and a timestamp helper. No database access.
 */
export class IssueRefused extends Error {
  readonly name = 'IssueRefused';
  constructor(message: string, readonly status: 400 | 404 | 409) { super(message); }
}

export const issueTime = (d: unknown): string | null => (d instanceof Date ? d.toISOString() : d ? String(d) : null);

/** How many times a report retries when two colleagues take the same next #number at once (bounded, never a loop). */
export const NUMBER_RETRIES = 2;
