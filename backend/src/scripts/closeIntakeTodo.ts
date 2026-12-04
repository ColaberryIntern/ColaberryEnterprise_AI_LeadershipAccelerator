/**
 * Close one Enterprise Intake to-do by hand, through the Basecamp ticket gate (two PDFs first). Ali, 2026-12-04.
 *
 *   node dist/scripts/closeIntakeTodo.js --step <intake id>:<step key>
 *   node dist/scripts/closeIntakeTodo.js --todo <todo id> <visual.html> <document.html>
 *
 * Every intake to-do body names one of these two commands; see directives/create-and-close-basecamp-tickets.md.
 *   --step  a checklist step (key: form, interview, research, options, meeting, proposal, approve, follow, signed). Runs
 *           the service's own closeStep: renders the step's visual and document PDFs, attaches them, closes through
 *           closeTicket. For a stuck step, trash its [bt-close-failed]/[bt-close-gave-up] comments first, or closeStep
 *           keeps waiting or stays given up. Needed because options, meeting, approve and follow have no second admin
 *           action that re-ticks them.
 *   --todo  any other to-do on an intake list ("Next:" and hand-added ones): renders the two pages the closer wrote (the
 *           visual must fit one page), attaches them and closes through closeTicket.
 *
 * Guards before any write: project 49670056 and the Basecamp identity Ali (17454835), valid arguments, and the to-do or
 * intake list must exist. Idempotent: PDF names are fixed per to-do (a re-run attaches nothing new) and closing a closed
 * to-do is a no-op. Exit code 1 when nothing closed.
 */
import fs from 'fs';
import { sequelize } from '../config/database';
import EnterpriseIntake from '../models/EnterpriseIntake';
import { bcGet } from '../services/ops/basecampClient';
import { attachPdfs, closeTicket, type CloseTicketResult } from '../services/ops/basecampTickets';
import { renderTicketPdf } from '../services/ops/ticketPdf';
import { CHECKLIST } from '../services/enterpriseIntake/enterpriseIntakeChecklist';
import { closeStep, type TickResult } from '../services/enterpriseIntake/enterpriseIntakeStepClose';
import { PROJECT, assertSafeTarget } from './backfillIntakeTicketDetails';

const invalid = (message: string) => Object.assign(new Error(message), { error_class: 'ValidationError' });

/** A checklist step: the service's own closeStep (two PDFs, then the gate). */
export async function closeOneStep(spec: string): Promise<TickResult> {
  await assertSafeTarget();
  const m = /^([0-9a-f-]{36}):([a-z]+)$/i.exec(String(spec || ''));
  if (!m || !CHECKLIST.some((s) => s.key === m[2])) throw invalid(`--step wants <intake uuid>:<step>, step one of ${CHECKLIST.map((s) => s.key).join(', ')}`);
  const intake = await EnterpriseIntake.findOne({ where: { id: m[1] } });
  if (!intake?.bc_todolist_id) throw invalid(`intake ${m[1]} has no Basecamp list`);
  return closeStep(PROJECT, String(intake.bc_todolist_id), m[2]);
}

/** Any other to-do on this project: two pages written by the closer -> PDFs -> attach -> closeTicket. */
export async function closeOneTodo(todoId: string, visualPath: string, documentPath: string): Promise<CloseTicketResult> {
  await assertSafeTarget();
  if (!/^\d+$/.test(String(todoId || ''))) throw invalid('--todo wants <todo id> <visual.html> <document.html>');
  if (!/\.html?$/i.test(String(visualPath)) || !/\.html?$/i.test(String(documentPath)) || visualPath === documentPath) {
    throw invalid('--todo needs two different .html pages: a one-page visual and a document');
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
  const i = argv.indexOf('--todo');
  if (i >= 0) {
    const r = await closeOneTodo(argv[i + 1], argv[i + 2], argv[i + 3]);
    console.log(JSON.stringify({ event: 'intake_close_todo', result: r }));
    if (!r.ok) process.exitCode = 1;
    return;
  }
  const s = argv.indexOf('--step');
  if (s < 0) throw invalid('use --step <intake id>:<step> or --todo <todo id> <visual.html> <document.html>');
  const r = await closeOneStep(argv[s + 1]);
  console.log(JSON.stringify({ event: 'intake_close_step', result: r }));
  if (r !== 'closed') process.exitCode = 1;
}

if (require.main === module) {
  main()
    .catch((e) => {
      console.error(JSON.stringify({ level: 'error', service: 'close-intake-todo', event: 'intake_close_aborted', outcome: 'failure', error_class: (e as { error_class?: string })?.error_class || (e as Error)?.name || 'UnknownError', context: { message: String((e as Error)?.message || e).slice(0, 300) } }));
      process.exitCode = 1;
    })
    .finally(() => { void sequelize.close().catch(() => undefined); });
}
