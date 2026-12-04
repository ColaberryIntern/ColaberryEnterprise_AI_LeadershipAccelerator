/**
 * enterpriseIntakeStepClose: an intake checklist step closes ONLY after its two PDFs are on it (BT1.4; Ali M0 Q1 A,
 * 2026-12-04: "the backend closes AI steps itself, only after it attaches its own two PDFs").
 *
 * closeStep: find the step's to-do, render its one-page visual and its document (enterpriseIntakeStepArtifacts ->
 * ticketPdf), attach both (basecampTickets.attachPdfs, once each), then close through basecampTickets.closeTicket,
 * which re-checks the three rules. Every step uses this path: AI steps when the service finishes them, Team and Ali
 * steps when the admin action on the Enterprise client page records them.
 *
 * FAILURE: a render, upload or refusal leaves the step OPEN and posts one marker comment
 * "[bt-close-failed:<step>] attempt n" with the reason. retryFailedStepCloses (called by the 5-minute sweep) retries
 * a step with n markers once the last is older than 15 min x 2^(n-1); after 3 failures it posts ONE
 * "[bt-close-gave-up:<step>]" comment (the dead letter) and never retries that step again. The markers are the
 * durable attempt counter, so no schema change was needed.
 * NOT HANDLED: if Basecamp is down when the marker itself would be posted, that step has no marker and only the FORM
 * step is re-driven without one (it is always due once the list exists); interview and research are re-driven because
 * their tick is stamped only on a close; any other step is closed with backfillIntakeTicketDetails.ts --close-step.
 * See directives/create-and-close-basecamp-tickets.md.
 */
import { Op } from 'sequelize';
import EnterpriseIntake from '../../models/EnterpriseIntake';
import ProjectUnderstandingRecord from '../../models/ProjectUnderstandingRecord';
import { bcGetAll, bcPost } from '../ops/basecampClient';
import { attachPdfs, closeTicket } from '../ops/basecampTickets';
import { renderTicketPdf } from '../ops/ticketPdf';
import { env } from '../../config/env';
import { CHECKLIST, checklistTitle, listTodos, type ListTodo } from './enterpriseIntakeChecklist';
import { stepArtifacts, type WriteupItem } from './enterpriseIntakeStepArtifacts';
import { esc } from './enterpriseIntakeText';

export type TickResult = 'closed' | 'not_on_list' | 'failed' | 'waiting' | 'gave_up' | 'busy';

export const MAX_CLOSE_ATTEMPTS = 3;
export const CLOSE_BACKOFF_MS = 15 * 60 * 1000;
export const failMark = (key: string) => `[bt-close-failed:${key}]`;
export const gaveUpMark = (key: string) => `[bt-close-gave-up:${key}]`;

const log = (event: string, outcome: 'success' | 'failure' | 'partial', context: Record<string, unknown>, err?: unknown) => {
  const line = {
    level: outcome === 'failure' ? 'error' : 'info', service: 'enterprise-intake-step-close', event, outcome,
    ...(err ? { error_class: (err as { error_class?: string })?.error_class || (err as Error)?.name || 'Error' } : {}),
    context: { ...context, ...(err ? { message: String((err as Error)?.message || err).slice(0, 300) } : {}) },
  };
  (outcome === 'failure' ? console.error : console.log)(JSON.stringify(line));
};

const inflight = new Set<string>();

async function writeupItems(i: EnterpriseIntake): Promise<WriteupItem[]> {
  if (!i.understanding_id) return [];
  const rec = await ProjectUnderstandingRecord.findByPk(i.understanding_id);
  return ((rec?.items as WriteupItem[]) || []).map((x) => ({ dimension: x.dimension, value: x.value }));
}

/** Render a step's two pages and put them on its to-do (once each). Used by closeStep and by the backfill (which records commentId for --undo). */
export async function attachStepArtifacts(project: string, todoId: number, intake: EnterpriseIntake, key: string): Promise<{ attached: string[]; commentId?: number }> {
  const a = stepArtifacts(intake, key, await writeupItems(intake));
  const visual = await renderTicketPdf(a.visual.html, { maxPages: 1 });
  const document = await renderTicketPdf(a.document.html);
  const r = await attachPdfs(project, todoId, [
    { name: a.visual.name, bytes: visual, caption: `${checklistTitle(CHECKLIST.find((s) => s.key === key)!)}: visual` },
    { name: a.document.name, bytes: document, caption: 'Document: the full record' },
  ]);
  return { attached: r.attached, ...(r.commentId ? { commentId: r.commentId } : {}) };
}

async function postFailure(project: string, todoId: number, key: string, attempt: number, err: unknown): Promise<void> {
  const why = String((err as Error)?.message || err).slice(0, 240);
  await bcPost(`/buckets/${project}/recordings/${todoId}/comments.json`, {
    content: `<div><strong>Could not close this step yet.</strong> ${esc(failMark(key))} attempt ${attempt}</div><div>Reason: ${esc(why)}</div><div>It needs its two PDFs first. The service retries (at most ${MAX_CLOSE_ATTEMPTS} attempts, with backoff); nothing was closed.</div>`,
  });
}

const findStep = (todos: ListTodo[], key: string) => {
  const step = CHECKLIST.find((s) => s.key === key);
  if (!step) throw new Error(`unknown checklist step ${key}`);
  return todos.find((t) => t.content === checklistTitle(step));
};

export type RetryDecision = 'retry' | 'wait' | 'give_up' | 'done';

/** Pure: what to do with a step given its failure markers (times) and whether it already gave up. */
export function retryDecision(markers: Date[], gaveUp: boolean, now: Date): RetryDecision {
  if (gaveUp) return 'done';
  if (markers.length >= MAX_CLOSE_ATTEMPTS) return 'give_up';
  if (!markers.length) return 'retry';
  const last = Math.max(...markers.map((d) => d.getTime()));
  return now.getTime() - last >= CLOSE_BACKOFF_MS * 2 ** (markers.length - 1) ? 'retry' : 'wait';
}

interface MarkerState { markers: Date[]; gaveUp: boolean }

async function markerState(project: string, todo: ListTodo, key: string): Promise<MarkerState> {
  if (todo.comments_count === 0) return { markers: [], gaveUp: false };
  const cs = await bcGetAll<{ content?: string; created_at?: string }>(`/buckets/${project}/recordings/${todo.id}/comments.json`);
  return {
    markers: cs.filter((c) => String(c.content).includes(failMark(key))).map((c) => new Date(c.created_at || 0)),
    gaveUp: cs.some((c) => String(c.content).includes(gaveUpMark(key))),
  };
}

/**
 * Close one checklist step with its two PDFs. Every caller (admin actions, the interview and research sweeps, the
 * retry pass) goes through the same attempt cap and backoff, read from the step's marker comments: within the
 * backoff it answers 'waiting' without trying; after MAX_CLOSE_ATTEMPTS it posts the dead-letter comment once and
 * answers 'gave_up'. Never throws for a render or Basecamp failure: it answers 'failed'.
 */
export async function closeStep(project: string, listId: string, key: string, now = new Date()): Promise<TickResult> {
  const lock = `${listId}:${key}`;
  if (inflight.has(lock)) return 'busy';
  inflight.add(lock);
  let todo: ListTodo | undefined;
  let attempt = 1;
  try {
    todo = findStep(await listTodos(project, listId), key);
    if (!todo) return 'not_on_list';
    if (todo.completed) return 'closed';
    const st = await markerState(project, todo, key);
    const d = retryDecision(st.markers, st.gaveUp, now);
    if (d === 'wait') return 'waiting';
    if (d === 'done') return 'gave_up';
    if (d === 'give_up') {
      await bcPost(`/buckets/${project}/recordings/${todo.id}/comments.json`, {
        content: `<div><strong>Gave up closing this step after ${MAX_CLOSE_ATTEMPTS} attempts.</strong> ${esc(gaveUpMark(key))}</div><div>To recover: fix the cause, trash the [bt-close-failed] and [bt-close-gave-up] comments on the to-do, then run node dist/scripts/backfillIntakeTicketDetails.js --close-step <intake id>:<step> in the backend container: it renders the two PDFs, attaches them and closes through the gate (the form, interview and research steps are also retried by the 5-minute sweep on their own once the markers are gone).</div>`,
      });
      log('enterprise_intake_step_close_gave_up', 'partial', { list_id: listId, step: key });
      return 'gave_up';
    }
    attempt = st.markers.length + 1;
    const intake = await EnterpriseIntake.findOne({ where: { bc_todolist_id: listId } as Record<string, unknown> });
    if (!intake) throw new Error(`no intake owns list ${listId}`);
    await attachStepArtifacts(project, todo.id, intake, key);
    const r = await closeTicket(project, todo.id);
    if (!r.ok) throw Object.assign(new Error(`close refused (rule ${r.rule}): ${r.reason}`), { error_class: 'ContractViolation' });
    log('enterprise_intake_step_closed', 'success', { list_id: listId, step: key, attempt });
    return 'closed';
  } catch (err) {
    log('enterprise_intake_step_close_failed', 'failure', { list_id: listId, step: key, attempt }, err);
    if (todo) await postFailure(project, todo.id, key, attempt, err).catch((e) => log('enterprise_intake_step_marker_failed', 'failure', { list_id: listId, step: key }, e));
    return 'failed';
  } finally {
    inflight.delete(lock);
  }
}

/**
 * The sweep pass: re-drive steps whose close failed (they carry a marker), and the form step whenever it is still
 * open. A step with no marker is never touched here: its own trigger (the interview, the research, an admin action)
 * closes it, because an open step without a marker usually means its work is not done yet.
 * Bounded: at most `limit` intakes per run, newest first, lists from the last 120 days; closeStep applies the cap.
 */
export async function retryFailedStepCloses(limit = 20, now = new Date()): Promise<{ retried: number; closed: number; gaveUp: number }> {
  const out = { retried: 0, closed: 0, gaveUp: 0 };
  const project = env.enterpriseIntakeBcProjectId;
  if (!project) return out;
  const intakes = await EnterpriseIntake.findAll({
    where: { bc_checklist_ready_at: { [Op.ne]: null }, created_at: { [Op.gt]: new Date(now.getTime() - 120 * 86400000) } } as Record<string, unknown>,
    order: [['created_at', 'DESC']],
    limit,
  });
  for (const i of intakes) {
    try {
      const listId = i.bc_todolist_id as string;
      for (const todo of await listTodos(project, listId)) {
        const step = CHECKLIST.find((s) => checklistTitle(s) === todo.content);
        if (!step || todo.completed) continue;
        const st = await markerState(project, todo, step.key);
        if (!st.markers.length && step.key !== 'form') continue;
        if (st.gaveUp) continue;
        const r = await closeStep(project, listId, step.key, now);
        if (r === 'closed' || r === 'failed') out.retried += 1;
        if (r === 'closed') out.closed += 1;
        if (r === 'gave_up') out.gaveUp += 1;
      }
    } catch (err) {
      log('enterprise_intake_retry_failed', 'failure', { intake_id: i.id }, err); // one client's error never stops the rest
    }
  }
  return out;
}
