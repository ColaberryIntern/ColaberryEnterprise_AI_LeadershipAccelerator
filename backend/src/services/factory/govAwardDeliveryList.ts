/**
 * govAwardDeliveryList (GV3.4): after Ali approves an award, the delivery build list in Basecamp, then ONE comment on the gov
 * ticket naming the approval and linking the list.
 *
 * Reuses GV3.3, it does not add a Basecamp writer of its own kind:
 *   - the client: govBasecampClient (30 s timeout per call, posts only as Ali, refuses on an identity mismatch), plus its
 *     two list calls (findListWithMarker, createList);
 *   - the retry policy: govBasecampRunner.withRetry (at most 3 attempts; 429 waits its Retry-After, 5xx/timeouts retry,
 *     any other 4xx fails at once);
 *   - the once-only ledger: gov_basecamp_events (govBasecampStore), key `delivery_list`, claimed BEFORE the create and marked
 *     done (with the list id) only after it stands; a failure releases it so the same approve POST retries it;
 *   - the marker: the list's description carries `gov-evt:<projectId>:delivery_list`, and EVERY attempt looks for it
 *     before creating, so a create that timed out after Basecamp made the list is adopted, never duplicated;
 *   - the comment: emitGovEvent approval_recorded (what: contract, approvalId = the approval row), idempotent per approval.
 *
 * The list lives in the SAME Basecamp project as the gov ticket (the ticket's bucket, board_tickets subject 'gov').
 * Never throws for a Basecamp failure: the approval is already recorded, so the outcome says what failed and that the
 * same approve is the retry. A database failure propagates (the route answers 500; re-approving is safe).
 */
import type { GovEventResult } from './govBasecampRunner';
import type { GovBcListOps } from './govBasecampClient';
import type { GovBcEventStore } from './govBasecampStore';
import { approvalNote, approverName, deliveryListDescription, deliveryListMarker, deliveryListName, DELIVERY_LIST_KEY,
  type ApprovalRecord } from './govAward';

export interface DeliveryListDeps {
  ticket: (projectId: string) => Promise<{ todoId: string; listId: string | null; bucket: string } | null>;
  client: (bucket: string) => GovBcListOps;
  store: GovBcEventStore;
  withRetry: <T>(fn: () => Promise<T>) => Promise<T>;
  emit: (event: unknown) => Promise<GovEventResult>;
  saveList: (projectId: string, listId: string, listUrl: string) => Promise<void>;
}

export type DeliveryListOutcome =
  | { state: 'created' | 'already'; listId: string; listUrl: string; comment: GovEventResult['outcome']; commentError?: string }
  | { state: 'failed' | 'in_flight' | 'no_ticket'; errorClass: string; message: string };

export interface DeliveryListInput { projectId: string; title: string; approval: ApprovalRecord; approverDisplay?: string | null }

const errorClassOf = (err: unknown): string => {
  const e = err as { errorClass?: string; error_class?: string; name?: string };
  return e?.errorClass ?? e?.error_class ?? (e?.name && e.name !== 'Error' ? e.name : 'UnknownError');
};

function log(level: 'info' | 'warn', event: string, context: Record<string, unknown>, extra: Record<string, unknown> = {}): void {
  const line = JSON.stringify({ timestamp: new Date().toISOString(), level, service: 'gov-award', event, ...extra, context });
  if (level === 'warn') console.warn(line); else console.log(line);
}

/** Open (or find) the delivery list, then post the approval comment with its link. Idempotent; see the header. */
export async function ensureDeliveryList(input: DeliveryListInput, deps: DeliveryListDeps): Promise<DeliveryListOutcome> {
  const { projectId, title, approval } = input;
  const ctx = { project_id: projectId, approval_id: approval.id };
  const ticket = await deps.ticket(projectId);
  if (!ticket) {
    log('warn', 'gov_award_list_no_ticket', ctx, { outcome: 'failure', error_class: 'NoTicket' });
    return { state: 'no_ticket', errorClass: 'NoTicket', message: 'The contract has no Basecamp ticket yet, so there is no project to open the delivery list in. Open the contract\'s list, then approve again.' };
  }
  const client = deps.client(ticket.bucket);
  let listId = approval.listId ?? await deps.store.bcId(projectId, DELIVERY_LIST_KEY);
  let listUrl = approval.listUrl;
  let state: 'created' | 'already' = 'already';
  if (!listId) {
    const claim = await deps.store.claim(projectId, DELIVERY_LIST_KEY);
    if (claim === 'busy') return { state: 'in_flight', errorClass: 'InFlight', message: 'The delivery list is being opened right now. Refresh in a minute.' };
    if (claim === 'done') listId = await deps.store.bcId(projectId, DELIVERY_LIST_KEY);
    else {
      const marker = deliveryListMarker(projectId);
      try {
        const list = await deps.withRetry(async () => {
          const found = await client.findListWithMarker(marker);
          if (found) return found;
          state = 'created';
          return client.createList(deliveryListName(title), deliveryListDescription(title, projectId));
        });
        await deps.store.markDone(projectId, DELIVERY_LIST_KEY, list.id);
        listId = list.id; listUrl = list.url;
      } catch (err) {
        await deps.store.release(projectId, DELIVERY_LIST_KEY);
        const errorClass = errorClassOf(err);
        log('warn', 'gov_award_list_failed', { ...ctx, message: String((err as Error)?.message ?? err).slice(0, 300) }, { outcome: 'failure', error_class: errorClass });
        return { state: 'failed', errorClass, message: 'Basecamp did not open the delivery list. The approval is recorded; press Approve award again to retry.' };
      }
    }
  }
  if (!listId) return { state: 'in_flight', errorClass: 'InFlight', message: 'The delivery list is being opened right now. Refresh in a minute.' };
  const url = listUrl ?? `https://3.basecamp.com/${process.env.BASECAMP_ACCOUNT_ID || '3945211'}/buckets/${ticket.bucket}/todolists/${listId}`;
  if (approval.listId !== listId || approval.listUrl !== url) await deps.saveList(projectId, listId, url);
  const comment = await deps.emit({ type: 'approval_recorded', projectId, contractTitle: title, what: 'contract', approvalId: approval.id,
    approverName: approverName(approval.approvedBy, input.approverDisplay), approverEmail: approval.approvedBy, at: approval.approvedAt,
    note: approvalNote(url) });
  log('info', 'gov_award_list_done', { ...ctx, state, comment: comment.outcome }, { outcome: comment.outcome === 'failed' ? 'partial' : 'success' });
  return { state, listId, listUrl: url, comment: comment.outcome, ...(comment.outcome === 'failed' || comment.outcome === 'no_ticket'
    ? { commentError: `${comment.errorClass ?? 'Error'}: the comment on the gov ticket did not post; press Approve award again to retry.` } : {}) };
}

/** Production deps (dynamic imports keep the model graph out of unit tests). */
export async function defaultDeliveryListDeps(): Promise<DeliveryListDeps> {
  const { httpGovBcClient } = await import('./govBasecampClient');
  const { sqlGovBcEventStore } = await import('./govBasecampStore');
  const { emitGovEvent, withRetry } = await import('./govBasecampRunner');
  const { sqlGovAwardStore } = await import('./govAwardStore');
  const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
  return {
    ticket: async (projectId) => {
      const { getTicket } = await import('../board/ticketStore');
      const t = await getTicket('gov', projectId);
      return t ? { todoId: t.todoId, listId: t.listId, bucket: t.bucket } : null;
    },
    client: (bucket) => httpGovBcClient(bucket),
    store: sqlGovBcEventStore(),
    withRetry: (fn) => withRetry(fn, sleep),
    emit: (ev) => emitGovEvent(ev),
    saveList: (p, id, url) => sqlGovAwardStore().setList(p, id, url),
  };
}
