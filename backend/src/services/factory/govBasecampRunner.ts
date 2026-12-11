/**
 * govBasecampRunner (GV3.3, "Basecamp follows the contract on its own"): executes govBasecamp's plan with an injected
 * Basecamp client, so nobody posts contract updates by hand.
 *
 * ## Call contract (for GV2.3 approvals, GV3.4 award, the phase gates, the needs form)
 *
 *   import { emitGovEvent } from '../factory/govBasecampRunner';
 *   const r = await emitGovEvent({ type: 'approval_recorded', projectId, contractTitle, what: 'gold_gate',
 *     approvalId, approverName: 'Ali Muwwakkil', approverEmail: 'ali@colaberry.com', at: new Date().toISOString() });
 *
 *   Events (govBasecamp.govEventSchema is the contract; anything else is rejected as `invalid`):
 *     phase_end          { phase: orient|draft|package, takeaway, brief?: {bytes|path, name?} }  (no brief: renderBriefPdf)
 *     needs_open         { count, dueOn? }        the gov lead's ONE to-do, title updated to N
 *     needs_answered     { remaining, dueOn? }    remaining = 0 retitles it "Nothing waiting" (never closed: no PDFs)
 *     approval_recorded  { what: client_email|facts_review|gold_gate|contract, approvalId, approverName, approverEmail, at,
 *                          note? }  NEVER put amounts or pricing in `note`: interns follow the ticket
 *     submitted          { at, receipt, packageSummary, finalBrief? }  comment with the 3 PDFs, then the ticket closes
 *     result_recorded    { result: lost|pass, reason, at, finalBrief? }  comment with the reason + the final Brief, then
 *                        the ticket closes (GV3.4). Won is not closed here: Ali approves it and it becomes a delivery build.
 *
 *   It NEVER throws: Basecamp being down must not fail an approval. It resolves a GovEventResult; `failed` is safe to
 *   fire again with the same event (that is the retry path), and an event fired twice posts once (`already`).
 *   Precondition: the contract's ticket exists (board_tickets, subject 'gov', opened by ensureGovTicket); without it the
 *   result is `no_ticket` and nothing is written.
 *
 * ## Failure-first
 *   Each Basecamp call: 30 s timeout (govBasecampClient), at most MAX_ATTEMPTS attempts, backoff 1 s then 2 s, a 429 waits
 *   its Retry-After (capped 30 s); 5xx, timeouts and network errors retry; any other 4xx (401, 403, 404, 422) and an
 *   identity mismatch fail at once. Basecamp is searched for the event's marker only when an earlier write of THIS key may
 *   have landed (GP4): a stale takeover ('reclaimed'), or a retry after this call's own post failed. A fresh claim posts
 *   without a lookup, so a to-do with hundreds of comments never blocks it.
 *   Idempotency: gov_basecamp_events (govBasecampStore) is claimed BEFORE the write and marked done only after it stands.
 *   A failure releases the claim ONLY when nothing can have landed. A post that timed out, or a comment that stands
 *   (posted or found by its marker) when markDone then fails, keeps the row pending: after STALE_MINUTES the next fire
 *   takes it over as 'reclaimed', finds the marker and adopts the comment ('already'), so it is never posted twice. On `submitted` the close happens only after the comment with its PDFs stands, and a
 *   failed close leaves the event `failed` (re-fire: the comment is `already`, the close is retried).
 *   Handled: duplicate and concurrent fires, 429, 5xx, timeouts, a POST that landed but timed out, a missing ticket,
 *   a Brief render failure, a missing or non-PDF file. Not handled (known): there is no automatic re-drive of a `failed`
 *   event (the caller or its next state change re-fires); a needs to-do deleted by hand fails as NotFoundError until its
 *   gov_basecamp_events row is removed; two needs events racing apply in arrival order, not event order.
 */
import { randomUUID } from 'crypto';
import { promises as fs } from 'fs';
import { govEventSchema, planGovEvent, planNeedsOps, type CommentPlan, type GovEvent, type GovPhase, type NeedsPlan, type PdfSource,
  type TodoState } from './govBasecamp';
import { GovBcError, httpGovBcClient, type GovBcClient } from './govBasecampClient';
import { sqlGovBcEventStore, won, type GovBcEventStore } from './govBasecampStore';
import type { ResultSummaryInput } from './govResultSummaryPdf';
import { govLeadEmail } from '../board/govTeam';

export const MAX_ATTEMPTS = 3;
export const MAX_PDF_BYTES = 50 * 1024 * 1024;
const NEEDS_DUE_DAYS = 3;

export type GovEventOutcome = 'posted' | 'already' | 'in_flight' | 'no_ticket' | 'invalid' | 'failed';
export interface GovEventResult { outcome: GovEventOutcome; writes: number; errorClass?: string; message?: string }

export interface GovTicketRef { todoId: string; listId: string | null; bucket: string }

export interface GovBasecampDeps {
  ticket: (projectId: string) => Promise<GovTicketRef | null>;
  client: (bucket: string) => GovBcClient;
  store: GovBcEventStore;
  /** GV3.1's brief page as PDF bytes ('final' = the contract Brief at submission). */
  renderBriefPdf: (input: { projectId: string; phase: GovPhase | 'final' }) => Promise<Buffer>;
  /** GV3.4: the result summary page for a lost / pass result (govResultSummaryPdf). */
  renderResultSummaryPdf: (input: ResultSummaryInput) => Promise<Buffer>;
  readFile: (path: string) => Promise<Buffer>;
  sleep: (ms: number) => Promise<void>;
  now: () => Date;
  leadEmail: () => string;
}

class RunError extends Error {
  constructor(message: string, public errorClass: string) { super(message); this.name = 'RunError'; }
}

function errorClassOf(err: unknown): string {
  const e = err as { errorClass?: string; name?: string; constructor?: { name?: string } };
  return e?.errorClass ?? (e?.name && e.name !== 'Error' ? e.name : e?.constructor?.name) ?? 'UnknownError';
}

/** Pure. Retry a GovBcError? 429, 5xx, and no-answer failures (timeout, network); never another 4xx or a refusal. */
export function isRetryable(err: unknown): boolean {
  if (!(err instanceof GovBcError)) return false;
  if (err.status === 429 || err.status >= 500) return true;
  return err.status === 0 && (err.errorClass === 'TimeoutError' || err.errorClass === 'UpstreamUnavailable');
}

/** Pure. Wait before retry `attempt` (0-based): Retry-After on a 429 (capped 30 s), else 1 s, 2 s, 4 s ... */
export function backoffMs(err: unknown, attempt: number): number {
  if (err instanceof GovBcError && err.status === 429 && err.retryAfterSec !== null) return Math.min(err.retryAfterSec * 1000, 30_000);
  return 1000 * 2 ** attempt;
}

/** fn with the capped retry policy. */
export async function withRetry<T>(fn: () => Promise<T>, sleep: (ms: number) => Promise<void>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try { return await fn(); } catch (err) {
      if (!isRetryable(err) || attempt + 1 >= MAX_ATTEMPTS) throw err;
      await sleep(backoffMs(err, attempt));
    }
  }
}

async function loadPdf(source: PdfSource, deps: GovBasecampDeps): Promise<Buffer> {
  let bytes: Buffer;
  try {
    if (source.kind === 'render') bytes = await deps.renderBriefPdf({ projectId: source.projectId, phase: source.phase });
    else if (source.kind === 'result_summary') {
      const { kind: _kind, ...input } = source;
      bytes = await deps.renderResultSummaryPdf(input);
    } else bytes = source.pdf.bytes ?? await deps.readFile(source.pdf.path as string);
  } catch (err) {
    throw new RunError(`Could not get the PDF: ${(err as Error)?.message ?? err}`, source.kind === 'given' ? 'PdfReadError' : 'BriefRenderError');
  }
  if (!Buffer.isBuffer(bytes) || bytes.length === 0) throw new RunError('The PDF is empty.', 'PdfInvalid');
  if (bytes.length > MAX_PDF_BYTES) throw new RunError('The PDF is over 50 MB.', 'PdfTooLarge');
  if (bytes.subarray(0, 5).toString('latin1') !== '%PDF-') throw new RunError('The file is not a PDF.', 'PdfInvalid');
  return bytes;
}

async function runComment(plan: CommentPlan, ev: GovEvent, t: GovTicketRef, deps: GovBasecampDeps): Promise<GovEventResult> {
  const client = deps.client(t.bucket);
  let writes = 0;
  const claim = await deps.store.claim(ev.projectId, plan.key);
  if (claim === 'busy') return { outcome: 'in_flight', writes };
  let outcome: GovEventOutcome = claim === 'done' ? 'already' : 'posted';
  if (won(claim)) {
    // GP4 attempt 4: look for the marker only when an earlier write of THIS key may have landed: a stale takeover, or a
    // retry after this call's own post failed. A fresh claim skips the lookup (nothing with this key exists yet), so a
    // to-do with hundreds of comments never blocks a post. A post that TIMED OUT keeps its pending row (not released):
    // the next fire after STALE_MINUTES takes it over as 'reclaimed' and looks first, so it is never posted twice.
    // GP4 attempt 5: so does a comment that STANDS (posted, or found by its marker) when markDone then fails: releasing it
    // would let the next fire claim fresh, skip the lookup and post the comment and its PDFs a second time.
    let mayHaveLanded = claim === 'reclaimed', timedOut = false, posted = false;
    try {
      // PDFs only for a claimed write (a duplicate renders nothing); a render or file failure releases the claim.
      const pdfs = await Promise.all(plan.attachments.map(async (a) => ({ name: a.name, bytes: await loadPdf(a.source, deps) })));
      const id = await withRetry(async () => {
        if (mayHaveLanded) {
          const existing = await client.findCommentWithMarker(t.todoId, plan.marker);
          if (existing) { outcome = 'already'; posted = true; return existing; }
        }
        const sgids: string[] = [];
        for (const p of pdfs) { sgids.push(await client.uploadPdf(p.name, p.bytes)); writes++; }
        let made: string;
        try { made = await client.postComment(t.todoId, plan.render(sgids)); } catch (e) {
          mayHaveLanded = true; // a retry looks first
          if (e instanceof GovBcError && e.errorClass === 'TimeoutError') timedOut = true; // once, for the whole call
          throw e;
        }
        posted = true; // it stands on Basecamp: from here a failure keeps the row pending, never released
        writes++;
        return made;
      }, deps.sleep);
      await deps.store.markDone(ev.projectId, plan.key, id);
    } catch (err) {
      // Released only when nothing can have landed. A timed-out post, or one that stands with markDone failing, stays
      // pending: the stale takeover ('reclaimed') looks for the marker and adopts it.
      if (!timedOut && !posted) await deps.store.release(ev.projectId, plan.key);
      throw err;
    }
  }
  if (plan.closeTicketAfter) {
    // The house gate decides (two distinct PDFs). A refusal is not retried: firing again after more PDFs land retries it.
    const r = await withRetry(() => client.closeTicketGated(t.todoId), deps.sleep);
    if (r.refusal) throw new RunError(`The comment is posted but the ticket was not closed: ${r.refusal}`, 'CloseRefused');
    if (r.closed) { writes++; outcome = 'posted'; }
  }
  return { outcome, writes };
}

async function runNeeds(plan: NeedsPlan, ev: GovEvent, t: GovTicketRef, deps: GovBasecampDeps): Promise<GovEventResult> {
  if (!t.listId) throw new RunError('The contract ticket has no list to hold the needs to-do.', 'NoContractList');
  const listId = t.listId;
  const client = deps.client(t.bucket);
  let todoId = await deps.store.bcId(ev.projectId, plan.key);
  let state: TodoState | null = null;
  if (todoId) {
    const id = todoId;
    state = await withRetry(() => client.getTodo(id), deps.sleep);
  } else {
    const found = await withRetry(() => client.findTodoWithMarker(listId, plan.marker), deps.sleep);
    if (found) {
      todoId = found.id; state = found;
      // A to-do created by a run whose ledger write failed: adopt it into the ledger.
      if (won(await deps.store.claim(ev.projectId, plan.key))) await deps.store.markDone(ev.projectId, plan.key, found.id);
    }
  }
  const ops = planNeedsOps(plan.count, plan.title, state);
  if (!ops.length) return { outcome: 'already', writes: 0 };
  let writes = 0;
  for (const op of ops) {
    if (op === 'create') {
      const claim = await deps.store.claim(ev.projectId, plan.key);
      if (!won(claim)) return { outcome: claim === 'busy' ? 'in_flight' : 'already', writes };
      try {
        const due = plan.dueOn ?? new Date(deps.now().getTime() + NEEDS_DUE_DAYS * 86400_000).toISOString().slice(0, 10);
        const id = await withRetry(async () => {
          const again = await client.findTodoWithMarker(listId, plan.marker);
          if (again) return again.id;
          const made = await client.createTodo(listId, { title: plan.title, description: plan.description, assigneeEmail: deps.leadEmail(), dueOn: due });
          writes++;
          return made;
        }, deps.sleep);
        await deps.store.markDone(ev.projectId, plan.key, id);
      } catch (err) {
        await deps.store.release(ev.projectId, plan.key);
        throw err;
      }
      continue;
    }
    const id = todoId as string;
    if (op === 'retitle') await withRetry(() => client.retitleTodo(id, plan.title), deps.sleep);
    writes++;
  }
  return { outcome: writes ? 'posted' : 'already', writes };
}

function log(level: 'info' | 'warn' | 'error', event: string, context: Record<string, unknown>, extra: Record<string, unknown> = {}): void {
  const line = JSON.stringify({ timestamp: new Date().toISOString(), level, service: 'gov-basecamp', event, ...extra, context });
  if (level === 'error') console.error(line); else if (level === 'warn') console.warn(line); else console.log(line);
}

/** Validate, plan and execute one event with the given deps. Never throws. */
export async function runGovEvent(input: unknown, deps: GovBasecampDeps): Promise<GovEventResult> {
  const started = Date.now();
  const parsed = govEventSchema.safeParse(input);
  if (!parsed.success) {
    const message = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ').slice(0, 300);
    log('warn', 'gov_basecamp_event_invalid', { message }, { outcome: 'failure', error_class: 'ValidationError' });
    return { outcome: 'invalid', writes: 0, errorClass: 'ValidationError', message };
  }
  const ev = parsed.data;
  const correlation_id = ev.correlationId ?? randomUUID();
  const ctx = { project_id: ev.projectId, type: ev.type };
  try {
    const ticket = await deps.ticket(ev.projectId);
    if (!ticket) {
      log('warn', 'gov_basecamp_no_ticket', ctx, { correlation_id, outcome: 'failure', error_class: 'NoTicket' });
      return { outcome: 'no_ticket', writes: 0, errorClass: 'NoTicket', message: 'The contract has no Basecamp ticket yet.' };
    }
    let result: GovEventResult = { outcome: 'already', writes: 0 };
    for (const plan of planGovEvent(ev)) {
      result = plan.kind === 'comment' ? await runComment(plan, ev, ticket, deps) : await runNeeds(plan, ev, ticket, deps);
    }
    log('info', 'gov_basecamp_event_done', { ...ctx, writes: result.writes },
      { correlation_id, outcome: result.outcome === 'posted' ? 'success' : result.outcome, duration_ms: Date.now() - started });
    return result;
  } catch (err) {
    const errorClass = errorClassOf(err);
    const message = String((err as Error)?.message ?? err).slice(0, 300);
    log('error', 'gov_basecamp_event_failed', { ...ctx, message },
      { correlation_id, outcome: 'failure', error_class: errorClass, duration_ms: Date.now() - started });
    return { outcome: 'failed', writes: 0, errorClass, message };
  }
}

// Default: the contract Brief (GV3.1) printed by boardBriefPdf (govBriefPdf.ts). A test or another build may register its own.
let briefRenderer: GovBasecampDeps['renderBriefPdf'] = async ({ projectId }) => (await import('./govBriefPdf')).renderGovContractBriefPdf({ projectId });
/** GV3.1 registers its brief-page-to-PDF renderer here at boot. */
export function registerGovBriefRenderer(fn: GovBasecampDeps['renderBriefPdf']): void { briefRenderer = fn; }

/** Production deps (dynamic imports keep the model graph out of unit tests). */
export function defaultGovBasecampDeps(): GovBasecampDeps {
  return {
    ticket: async (projectId) => {
      const { getTicket } = await import('../board/ticketStore');
      const t = await getTicket('gov', projectId);
      return t ? { todoId: t.todoId, listId: t.listId, bucket: t.bucket } : null;
    },
    client: (bucket) => httpGovBcClient(bucket),
    store: sqlGovBcEventStore(),
    renderBriefPdf: (i) => briefRenderer(i),
    renderResultSummaryPdf: async (i) => (await import('./govResultSummaryPdf')).renderResultSummaryPdf(i),
    readFile: (p) => fs.readFile(p),
    sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
    now: () => new Date(),
    leadEmail: govLeadEmail,
  };
}

/** THE entry point other modules call (see the call contract above). Never throws. */
export async function emitGovEvent(event: unknown, deps: Partial<GovBasecampDeps> = {}): Promise<GovEventResult> {
  return runGovEvent(event, { ...defaultGovBasecampDeps(), ...deps });
}
