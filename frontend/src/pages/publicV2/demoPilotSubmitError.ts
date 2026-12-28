/**
 * demoPilotSubmitError - turns a refused /demo-pilot submit into words the buyer can act on.
 *
 * 2026-12-28: the page used to answer every failure with "That did not send", even when the
 * server had said exactly which field it refused and why. A buyer was refused four times for a
 * process description over 5,000 characters and never learned that. The server's 400 carries
 * `details: [{ field, message }]` (handleCreateEnterpriseIntake); this maps it back onto the
 * form's own fields, so the same red text appears under the field as for a check in the page.
 */
import { FIELD_LABELS, FIELD_LIMITS, PilotForm, tooLongText } from './demoPilotModel';

export interface SubmitProblem {
  /** One line above the button. Always set. */
  message: string;
  /** Errors to show under named fields; empty when the failure was not about a field. */
  fields: Record<string, string>;
}

const GENERIC = 'That did not send. Please try again, or email info@colaberry.com and we will pick it up.';

interface ErrorLike {
  response?: { status?: number; data?: { details?: unknown } };
}

const isField = (name: string): name is keyof PilotForm => name in FIELD_LABELS;

function fieldText(name: keyof PilotForm, serverMessage: string): string {
  const limit = FIELD_LIMITS[name];
  if (limit && /too big|at most|<=/i.test(serverMessage)) {
    return `Please keep this under ${limit.toLocaleString('en-US')} characters. The short version is enough here; the AI interview after this form is where the detail goes.`;
  }
  return `Please check this answer: ${serverMessage}`;
}

export function submitProblem(err: unknown, sentLengths: Partial<Record<keyof PilotForm, number>> = {}): SubmitProblem {
  const res = (err as ErrorLike | null)?.response;
  if (res?.status === 429) {
    return { message: 'Too many tries in a short time. Please wait a minute and send it again; nothing you typed is lost.', fields: {} };
  }
  const details = Array.isArray(res?.data?.details) ? (res!.data!.details as unknown[]) : [];
  if (res?.status !== 400 || details.length === 0) return { message: GENERIC, fields: {} };

  const fields: Record<string, string> = {};
  for (const d of details) {
    const field = String((d as { field?: unknown })?.field ?? '');
    const message = String((d as { message?: unknown })?.message ?? '');
    if (isField(field) && !fields[field]) {
      const limit = FIELD_LIMITS[field];
      const length = sentLengths[field];
      fields[field] = limit && length && length > limit
        ? tooLongText(limit, length)
        : fieldText(field, message);
    }
  }
  const named = Object.keys(fields).map((f) => FIELD_LABELS[f as keyof PilotForm]).filter(Boolean);
  if (named.length === 0) return { message: GENERIC, fields: {} };
  return { message: `That did not send. Please fix: ${named.join(', ')} (marked in red above).`, fields };
}
