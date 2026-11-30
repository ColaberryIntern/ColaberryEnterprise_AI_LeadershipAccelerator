/**
 * Decision log (EP2.4), shared between staff and client code: the refusal class (its status is the HTTP status) and
 * the answer values. No database access.
 */
export const DECISION_ANSWERS = ['yes', 'no'] as const;
export type DecisionAnswer = typeof DECISION_ANSWERS[number];

export class DecisionRefused extends Error {
  readonly name = 'DecisionRefused';
  constructor(message: string, readonly status: 400 | 404 | 409) { super(message); }
}

const iso = (d: unknown) => (d instanceof Date ? d.toISOString() : d ? String(d) : null);
export { iso as decisionTime };
