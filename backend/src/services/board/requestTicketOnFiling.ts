/**
 * IC1.2 (CC-20261205-sch1; Ali on the 2026-12-07 internship call: "every request that you put, it creates a ticket ... I need
 * to add the Basecamp link here so you guys can access it, that way you can follow up"). A request gets its Basecamp ticket
 * when it is FILED, not only when an approver first opens it, so the intern can follow it from the start.
 *
 * It reuses ensureRequestTicket, the one path that opens these tickets (requestTicket.ts): same list, same body, same
 * idempotency (stored ticket, then a legacy ticket found by request id, then a new one). The actor is the first configured
 * approver (TOOL_GRANT_APPROVERS, default Ali), so the ticket is assigned to the intern AND the approver, as it is when the
 * approver opens it. When that approver later opens the request, the stored ticket is reused; nothing is opened twice.
 *
 * Failure: never fails the filing. The request is already saved and answered 201 before this runs. A `failed` outcome or a
 * thrown error is logged with its error class (request_ticket_on_file_failed); the ticket then opens the old way, when an
 * approver opens the request, or by the backfill script (scripts/backfillRequestTickets.ts). No retry here.
 */
import type { TicketKind, TicketOutcome } from './requestTicket';

export interface FiledRequest { id: string; kind: string }
export type EnsureFn = (kind: TicketKind, id: string, actorEmail: string) => Promise<TicketOutcome>;

const logWarn = (event: string, err: unknown, context: Record<string, unknown>): void => {
  console.warn(JSON.stringify({ level: 'warn', service: 'backend', event, outcome: 'failure',
    error_class: (err as Error)?.constructor?.name ?? 'UnknownError', context }));
};

/** Opens (or finds) the ticket for a just-filed request. Resolves to the outcome, or null when it could not be tried. */
export async function openTicketOnFiling(req: FiledRequest, deps: { ensure?: EnsureFn; approvers?: () => string[] } = {}): Promise<TicketOutcome | null> {
  const kind: TicketKind = req.kind === 'tool' ? 'tool' : 'change';
  try {
    const approvers = deps.approvers ?? (await import('../agentDomain/approverConfiguration')).configuredApprovers;
    const actor = approvers()[0];
    if (!actor) { logWarn('request_ticket_on_file_failed', new Error('NoApproverConfigured'), { id: req.id, kind }); return null; }
    const ensure = deps.ensure ?? (await import('./requestTicket')).ensureRequestTicket;
    const out = await ensure(kind, req.id, actor);
    if (out.kind === 'failed' || out.kind === 'not_found' || out.kind === 'wrong_kind') {
      console.warn(JSON.stringify({ level: 'warn', service: 'backend', event: 'request_ticket_on_file_failed', outcome: 'failure',
        error_class: out.kind === 'failed' ? 'UpstreamUnavailable' : 'ContractViolation', context: { id: req.id, kind, result: out.kind } }));
    } else {
      console.log(JSON.stringify({ level: 'info', service: 'backend', event: 'request_ticket_on_file', outcome: 'success', context: { id: req.id, kind, result: out.kind } }));
    }
    return out;
  } catch (err) {
    logWarn('request_ticket_on_file_failed', err, { id: req.id, kind });
    return null;
  }
}
