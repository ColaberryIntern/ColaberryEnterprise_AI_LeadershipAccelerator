/**
 * enterpriseIntakeChecklist: the client checklist (W29 plan, 2026-11-20) and the read of a client's list. Split out of
 * enterpriseIntakeBasecamp.ts (BT1.4) so the step-close module can use it without an import cycle; that file
 * re-exports everything here, so callers are unchanged.
 */
import { bcGetAll } from '../ops/basecampClient';

/** One checklist step. `days` is the due date, counted from the day the form arrived. */
export interface ChecklistStep {
  key: string;
  title: string;
  who: 'AI' | 'Team' | 'Ali';
  days: number;
}

/**
 * The checklist from the plan (2026-11-20). Every to-do is assigned to Ali (Q4 A) and has a due
 * date. `who` says who actually does the work, so the list reads like the plan.
 */
export const CHECKLIST: readonly ChecklistStep[] = [
  { key: 'form', title: 'Form answers and lead link on this list', who: 'AI', days: 0 },
  { key: 'interview', title: 'AI interview done: write-up and transcript on this list', who: 'AI', days: 0 },
  { key: 'research', title: 'Company research brief (site, size, news, systems)', who: 'AI', days: 1 },
  { key: 'options', title: 'Assess fit (build, guide or train) and draft 2-3 pilot options', who: 'Team', days: 2 },
  { key: 'meeting', title: 'Book the scoping meeting', who: 'Team', days: 3 },
  { key: 'proposal', title: 'Draft the proposal from the write-up and meeting notes', who: 'AI', days: 5 },
  { key: 'approve', title: 'Approve and send the proposal', who: 'Ali', days: 7 },
  { key: 'follow', title: 'Follow up every week until yes or no', who: 'Team', days: 14 },
  { key: 'signed', title: 'Signed: create the client project and portal login', who: 'AI', days: 30 },
];

export const checklistTitle = (s: ChecklistStep): string => `${s.who}: ${s.title}`;

export interface ListTodo { id: number; content: string; completed: boolean; description?: string; comments_count?: number; created_at?: string }

/** Every to-do on the list, open and done. Basecamp lists the two separately. */
export async function listTodos(project: string, listId: string): Promise<ListTodo[]> {
  const path = `/buckets/${project}/todolists/${listId}/todos.json`;
  const open = await bcGetAll<ListTodo>(path);
  const done = await bcGetAll<ListTodo>(`${path}?completed=true`);
  return [...open.map((t) => ({ ...t, completed: false })), ...done.map((t) => ({ ...t, completed: true }))];
}
