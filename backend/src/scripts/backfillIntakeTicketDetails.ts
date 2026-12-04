/**
 * BT1.6: bring the Enterprise Intake lists up to the ticket standard, once (Ali, 2026-12-04, M0 Q2 A).
 *
 *   node dist/scripts/backfillIntakeTicketDetails.js --dry [--intake <id>]
 *   node dist/scripts/backfillIntakeTicketDetails.js --ledger /app/bt-backfill.jsonl [--intake <id>]
 *   node dist/scripts/backfillIntakeTicketDetails.js --undo /app/bt-backfill.jsonl
 *   node dist/scripts/backfillIntakeTicketDetails.js --close-step <intake id>:<step key>
 *   node dist/scripts/backfillIntakeTicketDetails.js --close-todo <todo id> <visual.html> <document.html>
 *
 * --close-todo is the gated hand-close for any other to-do on an intake list ("Next:" and hand-added ones): it renders
 * the two pages the closer wrote (the visual must fit one page), attaches them and closes through closeTicket.
 *
 * --close-step is the recovery path for one stuck checklist step (see directives/create-and-close-basecamp-tickets.md):
 * after the [bt-close-failed]/[bt-close-gave-up] comments are trashed it runs the service's own closeStep (render the two
 * PDFs, attach, close through the gate). Needed because options, meeting, proposal, approve and follow have no second
 * admin action that re-ticks them.
 *
 * Two kinds of write, on project 49670056 (Colaberry Enterprise Intake) only, acting as Ali (17454835) only:
 *   describe: an OPEN to-do with an empty description gets the full body (checklist step -> checklistBody; anything
 *             else -> legacyTodoBody, which points at the list's comments for the source instead of guessing).
 *   attach:   a CLOSED checklist step with fewer than two PDFs gets its own visual + document PDFs and STAYS closed.
 * Sized on 2026-12-04 (read only): 51 describe, 6 attach, across 2 lists.
 *
 * IDEMPOTENT: a to-do with a description, or a closed step with two PDFs, is skipped, so a second run writes 0.
 * LEDGER: one JSON line per write, appended right after it lands (a crash keeps every write made so far).
 * UNDO: --undo <ledger> clears each description it wrote (only if the description is still exactly what it wrote;
 *       an edited one is left and reported) and trashes each attachment comment it posted. Undo is idempotent too.
 * FAILURE: each to-do is its own try/catch; a failure is logged with error_class and the run continues. Basecamp calls
 *       carry basecampClient's timeout and capped retries. Exit code 1 when any write failed.
 */
import fs from 'fs';
import { sequelize } from '../config/database';
import { env } from '../config/env';
import EnterpriseIntake from '../models/EnterpriseIntake';
import { bcGet, bcPut } from '../services/ops/basecampClient';
import { attachPdfs, closeTicket, pdfsOnTodo, renderTicketBody, type CloseTicketResult, type TicketBody } from '../services/ops/basecampTickets';
import { renderTicketPdf } from '../services/ops/ticketPdf';
import { CHECKLIST, checklistTitle, listTodos, type ListTodo } from '../services/enterpriseIntake/enterpriseIntakeChecklist';
import { checklistBody, legacyTodoBody } from '../services/enterpriseIntake/enterpriseIntakeTicketBodies';
import { attachStepArtifacts, closeStep, type TickResult } from '../services/enterpriseIntake/enterpriseIntakeStepClose';

export const PROJECT = '49670056';
export const ALI = 17454835;

type IntakeRef = Parameters<typeof checklistBody>[0];
export type PlanItem =
  | { kind: 'describe'; todoId: number; title: string; body: TicketBody }
  | { kind: 'attach'; todoId: number; title: string; key: string };

/** Pure: what one list needs. `pdfCount` = PDFs already on each closed checklist step. */
export function planForList(i: IntakeRef, todos: ListTodo[], pdfCount: Map<number, number>): PlanItem[] {
  const stepByTitle = new Map(CHECKLIST.map((s) => [checklistTitle(s), s]));
  const out: PlanItem[] = [];
  for (const t of todos) {
    const step = stepByTitle.get(t.content);
    if (!t.completed && !String(t.description || '').trim()) {
      const body = step ? checklistBody(i, step) : legacyTodoBody(i, t.content, t.created_at ? new Date(t.created_at) : null);
      out.push({ kind: 'describe', todoId: t.id, title: t.content, body });
    } else if (t.completed && step && (pdfCount.get(t.id) ?? 0) < 2) {
      out.push({ kind: 'attach', todoId: t.id, title: t.content, key: step.key });
    }
  }
  return out;
}

export type LedgerEntry =
  | { at: string; kind: 'describe'; todo_id: number; description: string }
  | { at: string; kind: 'attach'; todo_id: number; comment_id: number | null; files: string[] };

interface TodoFull {
  id: number; content: string; description?: string; due_on?: string | null; starts_on?: string | null;
  assignees?: { id: number }[]; completion_subscribers?: { id: number }[];
}

/** Basecamp's to-do update clears any field it is not sent, so every existing field goes back with the change. */
async function setDescription(todoId: number, description: string): Promise<void> {
  const t = await bcGet<TodoFull>(`/buckets/${PROJECT}/todos/${todoId}.json`);
  await bcPut(`/buckets/${PROJECT}/todos/${todoId}.json`, {
    content: t.content, description, notify: false,
    assignee_ids: (t.assignees || []).map((a) => a.id),
    completion_subscriber_ids: (t.completion_subscribers || []).map((a) => a.id),
    due_on: t.due_on ?? null, starts_on: t.starts_on ?? null,
  });
}

const log = (event: string, outcome: 'success' | 'failure', context: Record<string, unknown>, err?: unknown) =>
  (outcome === 'failure' ? console.error : console.log)(JSON.stringify({
    level: outcome === 'failure' ? 'error' : 'info', service: 'bt-backfill', event, outcome,
    ...(err ? { error_class: (err as { error_class?: string })?.error_class || (err as Error)?.name || 'UnknownError' } : {}),
    context: { ...context, ...(err ? { message: String((err as Error)?.message || err).slice(0, 300) } : {}) },
  }));

async function assertSafeTarget(): Promise<void> {
  if (String(env.enterpriseIntakeBcProjectId) !== PROJECT) throw Object.assign(new Error(`project is ${env.enterpriseIntakeBcProjectId}, expected ${PROJECT}`), { error_class: 'ContractViolation' });
  const me = await bcGet<{ id: number }>('https://3.basecampapi.com/3945211/my/profile.json');
  if (me.id !== ALI) throw Object.assign(new Error(`Basecamp identity is ${me.id}, not Ali (${ALI}); refusing`), { error_class: 'AuthError' });
}

export async function run(opts: { dry: boolean; ledger: string | null; intakeId: string | null }): Promise<{ describe: number; attach: number; written: number; failed: number }> {
  await assertSafeTarget();
  if (!opts.dry && !opts.ledger) throw new Error('--ledger <path> is required for a real run');
  const rows = await EnterpriseIntake.findAll({ where: opts.intakeId ? { id: opts.intakeId } : {} });
  const tally = { describe: 0, attach: 0, written: 0, failed: 0 };
  for (const intake of rows.filter((r) => r.bc_todolist_id)) {
    const todos = await listTodos(PROJECT, String(intake.bc_todolist_id));
    const pdfCount = new Map<number, number>();
    for (const t of todos.filter((x) => x.completed && CHECKLIST.some((s) => checklistTitle(s) === x.content))) {
      pdfCount.set(t.id, (await pdfsOnTodo(PROJECT, t.id)).pdfs.length);
    }
    const plan = planForList(intake, todos, pdfCount);
    log('bt_backfill_plan', 'success', { intake_id: intake.id, company: intake.company, describe: plan.filter((p) => p.kind === 'describe').length, attach: plan.filter((p) => p.kind === 'attach').length });
    for (const p of plan) {
      tally[p.kind]++;
      if (opts.dry) continue;
      try {
        if (p.kind === 'describe') {
          const html = renderTicketBody(p.body);
          await setDescription(p.todoId, html);
          fs.appendFileSync(opts.ledger as string, JSON.stringify({ at: new Date().toISOString(), kind: 'describe', todo_id: p.todoId, description: html } satisfies LedgerEntry) + '\n');
        } else {
          const r = await attachStepArtifacts(PROJECT, p.todoId, intake, p.key);
          fs.appendFileSync(opts.ledger as string, JSON.stringify({ at: new Date().toISOString(), kind: 'attach', todo_id: p.todoId, comment_id: r.commentId ?? null, files: r.attached } satisfies LedgerEntry) + '\n');
        }
        tally.written++;
      } catch (e) {
        tally.failed++;
        log('bt_backfill_write_failed', 'failure', { intake_id: intake.id, todo_id: p.todoId, kind: p.kind }, e);
      }
    }
  }
  return tally;
}

/** Reverse a ledger. A description someone has since edited is left alone and reported. */
export async function undo(ledgerPath: string): Promise<{ cleared: number; trashed: number; skipped: number; failed: number }> {
  await assertSafeTarget();
  const entries = fs.readFileSync(ledgerPath, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as LedgerEntry);
  const r = { cleared: 0, trashed: 0, skipped: 0, failed: 0 };
  for (const e of entries.reverse()) {
    try {
      if (e.kind === 'describe') {
        const t = await bcGet<TodoFull>(`/buckets/${PROJECT}/todos/${e.todo_id}.json`);
        if (String(t.description || '') !== e.description) { r.skipped++; log('bt_backfill_undo_skipped', 'success', { todo_id: e.todo_id, why: 'description changed since the backfill (or already cleared)' }); continue; }
        await setDescription(e.todo_id, '');
        r.cleared++;
      } else if (e.comment_id) {
        await bcPut(`/buckets/${PROJECT}/recordings/${e.comment_id}/status/trashed.json`);
        r.trashed++;
      } else {
        r.skipped++;
      }
    } catch (err) {
      r.failed++;
      log('bt_backfill_undo_failed', 'failure', { todo_id: e.todo_id, kind: e.kind }, err);
    }
  }
  return r;
}

/** Recovery for one stuck step: the service's own closeStep, after the operator has trashed its marker comments. */
export async function closeOneStep(spec: string): Promise<TickResult> {
  await assertSafeTarget();
  const m = /^([0-9a-f-]{36}):([a-z]+)$/i.exec(String(spec || ''));
  if (!m || !CHECKLIST.some((s) => s.key === m[2])) throw Object.assign(new Error(`--close-step wants <intake uuid>:<step>, step one of ${CHECKLIST.map((s) => s.key).join(', ')}`), { error_class: 'ValidationError' });
  const intake = await EnterpriseIntake.findOne({ where: { id: m[1] } });
  if (!intake?.bc_todolist_id) throw Object.assign(new Error(`intake ${m[1]} has no Basecamp list`), { error_class: 'ValidationError' });
  return closeStep(PROJECT, String(intake.bc_todolist_id), m[2]);
}

/** Gated hand-close of one to-do on this project: two pages written by the closer -> PDFs -> attach -> closeTicket. */
export async function closeOneTodo(todoId: string, visualPath: string, documentPath: string): Promise<CloseTicketResult> {
  await assertSafeTarget();
  if (!/^\d+$/.test(String(todoId || ''))) throw Object.assign(new Error('--close-todo wants <todo id> <visual.html> <document.html>'), { error_class: 'ValidationError' });
  if (!/\.html?$/i.test(String(visualPath)) || !/\.html?$/i.test(String(documentPath)) || visualPath === documentPath) {
    throw Object.assign(new Error('--close-todo needs two different .html pages: a one-page visual and a document'), { error_class: 'ValidationError' });
  }
  await bcGet(`/buckets/${PROJECT}/todos/${todoId}.json`); // 404s unless the to-do is on the Enterprise Intake project
  const visual = await renderTicketPdf(fs.readFileSync(visualPath, 'utf8'), { maxPages: 1 });
  const document = await renderTicketPdf(fs.readFileSync(documentPath, 'utf8'));
  await attachPdfs(PROJECT, todoId, [
    { name: `todo-${todoId}-visual.pdf`, bytes: visual, caption: 'Visual: what was done' },
    { name: `todo-${todoId}-document.pdf`, bytes: document, caption: 'Document: what changed and how it was checked' },
  ]);
  return closeTicket(PROJECT, todoId);
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const arg = (k: string) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] ?? null : null; };
  if (argv.includes('--close-todo')) {
    const i = argv.indexOf('--close-todo');
    const r = await closeOneTodo(argv[i + 1], argv[i + 2], argv[i + 3]);
    console.log(JSON.stringify({ event: 'bt_close_todo', result: r }));
    if (!r.ok) process.exitCode = 1;
    return;
  }
  if (argv.includes('--close-step')) {
    const r = await closeOneStep(arg('--close-step') as string);
    console.log(JSON.stringify({ event: 'bt_close_step', result: r }));
    if (r !== 'closed') process.exitCode = 1;
    return;
  }
  if (argv.includes('--undo')) {
    const r = await undo(arg('--undo') as string);
    console.log(JSON.stringify({ event: 'bt_backfill_undo', ...r }));
    if (r.failed) process.exitCode = 1;
    return;
  }
  const r = await run({ dry: argv.includes('--dry'), ledger: arg('--ledger'), intakeId: arg('--intake') });
  console.log(JSON.stringify({ event: 'bt_backfill', dry: argv.includes('--dry'), ...r }));
  if (r.failed) process.exitCode = 1;
}

if (require.main === module) {
  main()
    .catch((e) => { log('bt_backfill_aborted', 'failure', {}, e); process.exitCode = 1; })
    .finally(() => { void sequelize.close().catch(() => undefined); });
}
