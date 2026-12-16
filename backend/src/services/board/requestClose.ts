/**
 * Close an approved request once its work is live (Basecamp 10604723940, item 4).
 *
 * An approved request read "Being built" forever: the only thing that ends it is a `handed_over` build event, and the only
 * route that records one is admin-only. This is the board's door to the SAME service (recordBuildEvent), so every rule there
 * still holds: only an approved request, once, by a named person. It grants nothing and approves nothing.
 *
 * Who may call it is the route's gate (the requester of this row, or an approver).
 *
 * Idempotent: a request already handed over answers `already`, and nothing is written. Two presses in the same instant could
 * both pass the service's own check and write two events; every reader takes the first, so the request is closed either way.
 * Failure: anything but a named refusal is thrown, the route logs it and answers 500, and pressing again is safe. No retries.
 */
import { BuildEventRefusedError, recordBuildEvent } from '../agentDomain/toolRequestBuildProgressService';

export type CloseOutcome =
  | { kind: 'closed' | 'already'; message?: undefined }
  | { kind: 'not_found' | 'not_approved' | 'refused'; message: string };

export async function closeRequest(id: string, actor: string, note: string | null): Promise<CloseOutcome> {
  try {
    await recordBuildEvent({ changeRequestId: id, event: 'handed_over', actorIdentity: actor, note });
    return { kind: 'closed' };
  } catch (err) {
    if (!(err instanceof BuildEventRefusedError)) throw err;
    if (err.rule === 'already_handed_over') return { kind: 'already' };
    if (err.rule === 'request_not_found') return { kind: 'not_found', message: err.message };
    if (err.rule === 'not_approved') return { kind: 'not_approved', message: 'Only an approved request can be closed as done.' };
    return { kind: 'refused', message: err.message };
  }
}
