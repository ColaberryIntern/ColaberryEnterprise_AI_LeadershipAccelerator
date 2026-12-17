/**
 * Intern request tickets in the internship Basecamp project (CC-20261201-4x3a).
 *
 * Ali, 2026-12-02: "post all the tickets to the internship group and assign to me and copy them on so they can follow what's
 * going on ... Use one list for this with Change Request and Tools as different groups. Always include links to the ticket."
 *
 *   ONE list, "Intern Requests", in the internship project (AGENT_REQUEST_BC_BUCKET, default 24865175), with two groups,
 *   "Tools" and "Change Requests". Both are found BY NAME and created only when missing, so the first call sets them up and
 *   every later call reuses them: no hard-coded list or group id to drift between environments.
 *   Every ticket is assigned (2026-12-02: to the intern + whoever opened it, by email; AGENT_REQUEST_BC_ASSIGNEE, default
 *   17454835 Ali, when none of them is in the project) with a due date, and the intern who asked is subscribed
 *   (Basecamp's "followers"), so every comment on the ticket notifies them.
 *   Gov contracts get their OWN list, "Gov: <contract>" (createContractList), in the same project.
 *   postComment / completeTodo are the sync job's writers (services/board/ticketSync.ts).
 *
 * Idempotency: a ticket carries its request id in its description, and findTicket searches its group (open AND completed)
 * for it before anything is opened. A second click returns the first ticket.
 *
 * Failure: Basecamp errors propagate to the caller (logged there, reported to the board). Following is best effort: an
 * intern who is not a person in the project is reported as `follower: false` and the ticket still stands, because a ticket
 * without a follower is recoverable and a missing ticket is not. No retries here: the board button is the retry, and the
 * sync job recovers a missing follower (followTodo, services/board/ticketFollower.ts).
 *
 * This file lives in services/ops because services/agentDomain may not reach an outbound client (see toolBuildHandoffTicket).
 */
import { bcGet, bcGetAll, bcPost, bcPut } from './basecampClient';

export type TicketKind = 'tool' | 'change';

export const LIST_NAME = 'Intern Requests';
export const GROUP_NAME: Readonly<Record<TicketKind, string>> = Object.freeze({ tool: 'Tools', change: 'Change Requests' });
export const DUE_DAYS = 3;

const BUCKET = (): string => process.env.AGENT_REQUEST_BC_BUCKET || '24865175';
const ASSIGNEE = (): number => Number(process.env.AGENT_REQUEST_BC_ASSIGNEE || '17454835');

interface Named { id: number; name?: string; title?: string }
interface Todo { id?: number; description?: string; app_url?: string }
interface Dock { name?: string; id?: number }

/** Pure: the due date, DUE_DAYS from now, as YYYY-MM-DD. */
export function dueOn(now: Date): string {
  return new Date(now.getTime() + DUE_DAYS * 86400_000).toISOString().slice(0, 10);
}

/** Pure: the record with this name (Basecamp lists carry `name`, some payloads `title`). */
export function byName<T extends Named>(items: T[], name: string): T | undefined {
  return items.find((x) => (x.name ?? x.title ?? '').trim().toLowerCase() === name.toLowerCase());
}

/** The project's to-dos tool (todoset) id. */
async function todosetId(): Promise<number> {
  const b = BUCKET();
  const project = await bcGet<{ dock?: Dock[] }>(`/projects/${b}.json`);
  const todoset = (project.dock || []).find((d) => d.name === 'todoset');
  if (!todoset?.id) throw new Error(`Basecamp project ${b} has no to-dos tool`);
  return todoset.id;
}

/** A to-do list in the internship project found BY NAME, created only when missing (so a second call reuses it). */
async function findOrCreateList(name: string, description: string): Promise<Named> {
  const b = BUCKET();
  const ts = await todosetId();
  const lists = await bcGetAll<Named>(`/buckets/${b}/todosets/${ts}/todolists.json`);
  return byName(lists, name) ?? await bcPost<Named>(`/buckets/${b}/todosets/${ts}/todolists.json`, { name, description });
}

/** Pure: a gov contract's own list name. Basecamp list names are kept short; the full title is in the to-do. */
export function contractListName(title: string): string {
  const t = title.replace(/\s+/g, ' ').trim();
  return `Gov: ${t.length > 120 ? `${t.slice(0, 119)}…` : t}`;
}

/** A gov contract's own list "Gov: <contract>" in the internship project, found by name or created (idempotent). */
export async function createContractList(title: string): Promise<{ listId: number; name: string }> {
  const name = contractListName(title);
  const list = await findOrCreateList(name, `Proposal work for the gov contract "${title.replace(/</g, '&lt;')}". One list per contract; Ali, Sharath and the assigned interns follow it.`);
  return { listId: list.id, name };
}

let setup: Promise<{ listId: number; groups: Record<TicketKind, number> }> | null = null;

/** The list and its two groups, found or created once per process. A failure clears the memo so the next call retries. */
export function ensureList(): Promise<{ listId: number; groups: Record<TicketKind, number> }> {
  if (!setup) {
    setup = (async () => {
      const b = BUCKET();
      const list = await findOrCreateList(LIST_NAME, 'Tool and change requests from interns. One ticket per request, opened the first time Ali or Kes opens the request.');
      const groups = await bcGetAll<Named>(`/buckets/${b}/todolists/${list.id}/groups.json`);
      const out = {} as Record<TicketKind, number>;
      for (const kind of ['tool', 'change'] as TicketKind[]) {
        const g = byName(groups, GROUP_NAME[kind]) ?? await bcPost<Named>(`/buckets/${b}/todolists/${list.id}/groups.json`, { name: GROUP_NAME[kind] });
        out[kind] = g.id;
      }
      return { listId: list.id, groups: out };
    })().catch((err) => { setup = null; throw err; });
  }
  return setup;
}

/**
 * AB4.2 (1.71.0): a group in the Intern Requests list found BY NAME, created only when missing, so asking twice (or two
 * tickets at once after a restart) finds the first one. The caller (services/board/capabilityBasecamp) also stores the id.
 */
export async function findOrCreateGroup(name: string): Promise<{ id: number; url: string | null }> {
  const b = BUCKET();
  const { listId } = await ensureList();
  const groups = await bcGetAll<Named & { app_url?: string }>(`/buckets/${b}/todolists/${listId}/groups.json`);
  const g = byName(groups, name) ?? await bcPost<Named & { app_url?: string }>(`/buckets/${b}/todolists/${listId}/groups.json`, { name });
  return { id: g.id, url: g.app_url ?? null };
}

/** A to-do in this list (open or completed) whose description carries `marker`, or null. */
export async function findTodoIn(listId: number, marker: string): Promise<string | null> {
  if (!marker) return null;
  for (const completed of ['false', 'true']) {
    const todos = await bcGetAll<Todo>(`/buckets/${BUCKET()}/todolists/${listId}/todos.json?completed=${completed}`);
    const hit = todos.find((t) => String(t.description ?? '').includes(marker));
    if (hit?.app_url) return hit.app_url;
  }
  return null;
}

/** The ticket already opened for this request in its group, open or completed. */
export async function findTicket(kind: TicketKind, requestId: string): Promise<string | null> {
  if (!requestId) return null;
  const { groups } = await ensureList();
  return findTodoIn(groups[kind], requestId);
}

export type Person = { id: number; email_address?: string };
const norm = (e: string): string => e.trim().toLowerCase();
const warn = (event: string, err: unknown, context: Record<string, unknown>): void => {
  console.warn(JSON.stringify({ level: 'warn', service: 'backend', event,
    error_class: (err as Error)?.constructor?.name ?? 'UnknownError', context }));
};

/** The internship project's people, read once per ticket (once per run by the sync job). */
export async function projectPeople(): Promise<Person[]> {
  return bcGetAll<Person>(`/projects/${BUCKET()}/people.json`);
}

/** Pure: the person id for an email among the project's people (case-insensitive). Null when not in the project. */
export function idIn(people: Person[], email: string): number | null {
  const e = norm(email);
  if (!e) return null;
  return people.find((p) => norm(String(p.email_address ?? '')) === e)?.id ?? null;
}

/** The intern's person id in the internship project, matched by email. Null when they are not in it. */
export async function personIdFor(email: string): Promise<number | null> {
  if (!norm(email)) return null;
  return idIn(await projectPeople(), email);
}

/**
 * Subscribes one person (by email) to a ticket, keeping everyone already following it (CC-20261215-f7qn). Basecamp answers
 * with the resulting followers; when it does, the person must be among them, so a subscribe that did nothing is an error
 * and not a success. Idempotent. Basecamp errors propagate (the sync logs them and tries again next run).
 */
export async function followTodo(todoId: string, email: string, people: Person[]): Promise<'following' | 'not_in_project'> {
  const id = idIn(people, email);
  if (id === null) return 'not_in_project';
  const res = await bcPut<{ subscribers?: Array<{ id: number }> }>(`/buckets/${BUCKET()}/recordings/${todoId}/subscription.json`, { subscriptions: [id] });
  if (res?.subscribers && !res.subscribers.some((s) => s.id === id)) throw new Error('Basecamp did not add the follower.');
  return 'following';
}

/** The project every intern-request and gov ticket lives in (stored on board_tickets.bucket). */
export function ticketBucket(): string { return BUCKET(); }

export interface TicketInput {
  title: string;
  description: string;
  requesterEmail?: string;
  /** People to assign (the intern(s) and whoever clicked). Absent: the default assignee (Ali). */
  assigneeEmails?: string[];
  /** Extra followers besides the requester (e.g. Sharath on a gov contract). */
  followerEmails?: string[];
  /** YYYY-MM-DD. Absent: DUE_DAYS from now. A gov contract's to-do is due on its close date. */
  dueOn?: string;
}

export interface OpenedTicket {
  url: string;
  todoId: string;
  listId: string;
  /** True when the requester was subscribed. */
  follower: boolean;
  /** Emails (assignees or followers) that are not people in the internship project; the ticket stands without them. */
  missing: string[];
}

/**
 * Opens one to-do in a list or group, assigned and due, then subscribes the requester and followers (best effort).
 * Assignees not found in the project are reported in `missing`; when none is found the default assignee (Ali) gets it,
 * so a ticket is never unassigned. A people read or a subscribe that fails is logged and the ticket still stands.
 */
export async function openTicketIn(listId: number, input: TicketInput, now = new Date()): Promise<OpenedTicket> {
  const wanted = [...new Set((input.assigneeEmails ?? []).map(norm).filter(Boolean))];
  const watchers = [...new Set([input.requesterEmail ?? '', ...(input.followerEmails ?? [])].map(norm).filter(Boolean))];
  let people: Person[] = [];
  if (wanted.length || watchers.length) {
    try { people = await projectPeople(); } catch (err) { warn('intern_ticket_people_failed', err, { listId }); }
  }
  const missing = [...new Set([...wanted, ...watchers].filter((e) => idIn(people, e) === null))];
  const assigneeIds = [...new Set(wanted.map((e) => idIn(people, e)).filter((x): x is number => x !== null))];
  const made = await bcPost<Todo>(`/buckets/${BUCKET()}/todolists/${listId}/todos.json`, {
    content: input.title, description: input.description,
    assignee_ids: assigneeIds.length ? assigneeIds : [ASSIGNEE()], due_on: input.dueOn ?? dueOn(now),
  });
  if (!made?.app_url || !made.id) throw new Error('Basecamp did not return the new to-do.');
  const subscriberIds = [...new Set(watchers.map((e) => idIn(people, e)).filter((x): x is number => x !== null))];
  const requesterId = idIn(people, input.requesterEmail ?? '');
  let follower = false;
  if (subscriberIds.length) {
    try {
      await bcPut(`/buckets/${BUCKET()}/recordings/${made.id}/subscription.json`, { subscriptions: subscriberIds });
      follower = requesterId !== null;
    } catch (err) { warn('intern_ticket_follower_failed', err, { listId }); }
  }
  return { url: made.app_url, todoId: String(made.id), listId: String(listId), follower, missing };
}

interface AssignTodo { content?: string; description?: string | null; due_on?: string | null; starts_on?: string | null;
  assignees?: Array<{ id: number }>; completion_subscribers?: Array<{ id: number }> }
const BC_ID = /^\d{1,14}$/;

/**
 * Adds people (by email) as assignees of an existing to-do, keeping everyone already on it (2026-12-13). Basecamp's update
 * replaces every field it is sent, so the to-do is read first and its content, description, dates and completion
 * subscribers are sent back unchanged. No change needed: nothing is written. Emails that are not people in the project come
 * back in `missing`. Idempotent: a second call finds them assigned and writes nothing. Errors propagate (the caller logs).
 */
export async function addAssignees(bucket: string, todoId: string, emails: string[]): Promise<{ added: number[]; missing: string[] }> {
  if (!BC_ID.test(bucket) || !BC_ID.test(todoId)) throw new Error('Not a Basecamp id');
  const wanted = [...new Set(emails.map(norm).filter(Boolean))];
  if (!wanted.length) return { added: [], missing: [] };
  const people = await bcGetAll<Person>(`/projects/${bucket}/people.json`);
  const missing = wanted.filter((e) => idIn(people, e) === null);
  const ids = [...new Set(wanted.map((e) => idIn(people, e)).filter((x): x is number => x !== null))];
  const todo = await bcGet<AssignTodo>(`/buckets/${bucket}/todos/${todoId}.json`);
  const have = (todo.assignees ?? []).map((a) => a.id);
  const added = ids.filter((i) => !have.includes(i));
  if (!added.length) return { added, missing };
  await bcPut(`/buckets/${bucket}/todos/${todoId}.json`, {
    content: todo.content ?? '', description: todo.description ?? '', assignee_ids: [...have, ...added],
    completion_subscriber_ids: (todo.completion_subscribers ?? []).map((p) => p.id), due_on: todo.due_on ?? null, starts_on: todo.starts_on ?? null,
  });
  return { added, missing };
}

/** Opens one ticket in the kind's group of the Intern Requests list. */
export async function openTicket(kind: TicketKind, input: TicketInput, now = new Date()): Promise<OpenedTicket> {
  const { groups } = await ensureList();
  return openTicketIn(groups[kind], input, now);
}

/** Posts one comment on a ticket (the sync job's only way to write to it). Returns the comment's id. */
export async function postComment(todoId: string, html: string): Promise<{ id: string }> {
  const made = await bcPost<{ id?: number }>(`/buckets/${BUCKET()}/recordings/${todoId}/comments.json`, { content: html });
  if (!made?.id) throw new Error('Basecamp did not return the new comment.');
  return { id: String(made.id) };
}

/**
 * Marks a ticket's to-do complete. Used ONLY for a declined request.
 * BC_CLOSE_RULE_OVERRIDE: Ali, 2026-12-02: a declined intern request gets one note and is completed, exempt from the
 * two-PDF close rule (that rule governs finished work; a decline has no work product). Basecamp answers 204.
 */
/** Every comment on this ticket (at most 5 pages), with who wrote it. GET only. */
export async function listComments(todoId: string): Promise<Array<{ id: string; at: string; email: string; html: string }>> {
  const all = await bcGetAll<{ id?: number; created_at?: string; content?: string; creator?: { email_address?: string } }>(`/buckets/${BUCKET()}/recordings/${todoId}/comments.json`, { maxPages: 5 });
  return all.filter((c) => c?.id && c.created_at).map((c) => ({ id: String(c.id), at: new Date(String(c.created_at)).toISOString(), email: String(c.creator?.email_address ?? ''), html: String(c.content ?? '') }));
}

export async function completeTodo(todoId: string): Promise<void> {
  await bcPost<null>(`/buckets/${BUCKET()}/todos/${todoId}/completion.json`, {});
}

/** The owner of an approved request is not a person in the internship project, so the to-do cannot be theirs. */
export class OwnerNotInProjectError extends Error {
  constructor(email: string) {
    super(`${email} is not a person in the internship Basecamp project, so the ticket cannot be assigned to them.`);
    this.name = 'OwnerNotInProjectError';
  }
}

interface FullTodo {
  completed?: boolean; content?: string; description?: string; starts_on?: string | null;
  completion_subscribers?: Array<{ id: number }>;
}

/**
 * Makes ONE person the owner of a ticket, with a due date, and keeps the person who FILED the request assigned beside
 * them (CC-20261212-knae; Ali, 2026-12-12: the approver owns an approved change request; Ali, 2026-12-14: "whoever put
 * the request should be added to the bc tickets ... so they know what's going on"). The owner is named in the ticket's
 * owner comment; the requester is an assignee so the ticket shows on their own Basecamp assignments, and is also
 * subscribed so every comment reaches them.
 *
 * Basecamp's to-do PUT clears any field it is not sent, so the content, description, start date and completion
 * subscribers are read first and sent back unchanged. A completed to-do is left alone ('completed', no write): the work
 * is done and a new owner would only notify people about nothing. Same input, same end state, so a retry is safe.
 *
 * Failure: an owner who is not in the project throws OwnerNotInProjectError (never silently someone else's ticket);
 * a requester who is not in the project is simply not added (logged, the ticket stands with its owner); Basecamp errors
 * propagate. Subscribing the requester is best effort (logged), as when the ticket opened.
 */
export async function assignTodo(todoId: string, ownerEmail: string, dueOn: string, requesterEmail?: string): Promise<'assigned' | 'completed'> {
  const path = `/buckets/${BUCKET()}/todos/${todoId}.json`;
  const todo = await bcGet<FullTodo>(path);
  if (todo.completed) return 'completed';
  const people = await projectPeople();
  const ownerId = idIn(people, ownerEmail);
  if (ownerId === null) throw new OwnerNotInProjectError(ownerEmail);
  const requesterId = idIn(people, requesterEmail ?? '');
  if (requesterEmail && requesterId === null) {
    warn('intern_ticket_requester_not_in_project', new Error('not in project'), { todoId });
  }
  await bcPut(path, {
    content: todo.content ?? '', description: todo.description ?? '', starts_on: todo.starts_on ?? null,
    completion_subscriber_ids: (todo.completion_subscribers ?? []).map((p) => p.id),
    assignee_ids: [...new Set([ownerId, ...(requesterId !== null ? [requesterId] : [])])], due_on: dueOn, notify: true,
  });
  if (requesterId !== null) {
    try {
      await bcPut(`/buckets/${BUCKET()}/recordings/${todoId}/subscription.json`, { subscriptions: [requesterId] });
    } catch (err) { warn('intern_ticket_follower_failed', err, { todoId }); }
  }
  return 'assigned';
}

/** Whether a ticket's to-do is completed. Basecamp errors propagate (the sync logs them and checks again next run). */
export async function isTodoCompleted(todoId: string): Promise<boolean> {
  const todo = await bcGet<{ completed?: boolean }>(`/buckets/${BUCKET()}/todos/${todoId}.json`);
  return todo?.completed === true;
}

/** Test seam: forget the memoized list setup. */
export function resetForTests(): void { setup = null; }
