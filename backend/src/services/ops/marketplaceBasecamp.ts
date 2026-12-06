/**
 * marketplaceBasecamp - the Basecamp writers for Marketplace opportunities (Marketplace Intake MK2.3, CC-20261206-ab28).
 *
 * Every opportunity gets its OWN list in the Marketplace Builds project (MARKETPLACE_BC_PROJECT_ID, default 49814305).
 * This is deliberately NOT the gov/intern project (AGENT_REQUEST_BC_BUCKET): those writers in internRequestTickets.ts stay
 * untouched, and nothing here reads the gov setting. A to-do is closed ONLY through basecampTickets.closeTicket (the
 * two-PDF gate, scripts/lint-bc-close.js); this file has no completion call of its own.
 *
 * Failure: Basecamp errors (BcTimeoutError, HTTP errors from basecampClient, which carries the timeout and capped retries)
 * propagate to the caller; marketplaceTicket.ts records which steps finished so the next press resumes. No retries here.
 * Lives in services/ops because services/marketplace may not reach an outbound client directly.
 */
import { bcGet, bcGetAll, bcPost, bcUploadAttachment } from './basecampClient';
import { closeTicket, type CloseTicketResult } from './basecampTickets';

export const DEFAULT_PROJECT = '49814305';
export const ALI_PERSON_ID = 17454835;

export const marketplaceProject = (): string => process.env.MARKETPLACE_BC_PROJECT_ID || DEFAULT_PROJECT;

interface Dock { name?: string; id?: number }
export interface BcList { id: number; name?: string; description?: string; app_url?: string }
export interface BcTodo { id: number; content?: string; description?: string; app_url?: string; completed?: boolean }
type Person = { id: number; email_address?: string };

async function todosetId(project: string): Promise<number> {
  const p = await bcGet<{ dock?: Dock[] }>(`/projects/${project}.json`);
  const ts = (p.dock || []).find((d) => d.name === 'todoset');
  if (!ts?.id) throw new Error(`Basecamp project ${project} has no to-dos tool`);
  return ts.id;
}

/** The list whose description carries `marker` (a run that created it but failed before saving), or null. */
export async function findListByMarker(marker: string, project = marketplaceProject()): Promise<BcList | null> {
  const ts = await todosetId(project);
  const lists = await bcGetAll<BcList>(`/buckets/${project}/todosets/${ts}/todolists.json`);
  return lists.find((l) => String(l.description ?? '').includes(marker)) ?? null;
}

export async function createList(name: string, description: string, project = marketplaceProject()): Promise<BcList> {
  const ts = await todosetId(project);
  const made = await bcPost<BcList>(`/buckets/${project}/todosets/${ts}/todolists.json`, { name, description });
  if (!made?.id) throw new Error('Basecamp did not return the new list.');
  return made;
}

export async function getList(listId: string, project = marketplaceProject()): Promise<BcList> {
  return bcGet<BcList>(`/buckets/${project}/todolists/${listId}.json`);
}

/** Every to-do on the list, open and completed. */
export async function todosIn(listId: string, project = marketplaceProject()): Promise<BcTodo[]> {
  const base = `/buckets/${project}/todolists/${listId}/todos.json`;
  return [...(await bcGetAll<BcTodo>(base)), ...(await bcGetAll<BcTodo>(`${base}?completed=true`))];
}

/** A list's to-do groups (a group is itself a to-do list: add to-dos to it with createTodo(group.id, ...)). MK3.2. */
export async function groupsIn(listId: string, project = marketplaceProject()): Promise<BcList[]> {
  return bcGetAll<BcList>(`/buckets/${project}/todolists/${listId}/groups.json`);
}

export async function createGroup(listId: string, name: string, project = marketplaceProject()): Promise<BcList> {
  const made = await bcPost<BcList>(`/buckets/${project}/todolists/${listId}/groups.json`, { name });
  if (!made?.id) throw Object.assign(new Error('Basecamp did not return the new group.'), { name: 'ContractViolation' });
  return made;
}

export interface NewTodo { content: string; description: string; assigneeIds: number[]; dueOn: string }

/** One to-do, always assigned and dated (the house rule: every to-do has an assignee and a due date). */
export async function createTodo(listId: string, t: NewTodo, project = marketplaceProject()): Promise<BcTodo> {
  const made = await bcPost<BcTodo>(`/buckets/${project}/todolists/${listId}/todos.json`, {
    content: t.content, description: t.description, assignee_ids: t.assigneeIds.length ? t.assigneeIds : [ALI_PERSON_ID], due_on: t.dueOn,
  });
  if (!made?.id) throw new Error('Basecamp did not return the new to-do.');
  return made;
}

/** The person id for an email among the project's people, or null (case-insensitive). */
export async function personIdFor(email: string, project = marketplaceProject()): Promise<number | null> {
  const e = email.trim().toLowerCase();
  if (!e) return null;
  const people = await bcGetAll<Person>(`/projects/${project}/people.json`);
  return people.find((p) => String(p.email_address ?? '').trim().toLowerCase() === e)?.id ?? null;
}

export async function postComment(todoId: string, html: string, project = marketplaceProject()): Promise<void> {
  const made = await bcPost<{ id?: number }>(`/buckets/${project}/recordings/${todoId}/comments.json`, { content: html });
  if (!made?.id) throw new Error('Basecamp did not return the new comment.');
}

export const uploadAttachment = bcUploadAttachment;

/** Close through the two-PDF gate. A refusal is an answer, not an error: the caller leaves the to-do open. */
export async function closeThroughGate(todoId: string, project = marketplaceProject()): Promise<CloseTicketResult> {
  return closeTicket(project, todoId);
}
