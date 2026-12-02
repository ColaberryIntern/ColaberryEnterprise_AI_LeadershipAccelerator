/**
 * Intern request tickets in the internship Basecamp project (CC-20261201-4x3a).
 *
 * Ali, 2026-12-02: "post all the tickets to the internship group and assign to me and copy them on so they can follow what's
 * going on ... Use one list for this with Change Request and Tools as different groups. Always include links to the ticket."
 *
 *   ONE list, "Intern Requests", in the internship project (AGENT_REQUEST_BC_BUCKET, default 24865175), with two groups,
 *   "Tools" and "Change Requests". Both are found BY NAME and created only when missing, so the first call sets them up and
 *   every later call reuses them: no hard-coded list or group id to drift between environments.
 *   Every ticket is assigned to AGENT_REQUEST_BC_ASSIGNEE (default 17454835, Ali) with a due date, and the intern who asked
 *   is subscribed (Basecamp's "followers"), so every comment on the ticket notifies them.
 *
 * Idempotency: a ticket carries its request id in its description, and findTicket searches its group (open AND completed)
 * for it before anything is opened. A second click returns the first ticket.
 *
 * Failure: Basecamp errors propagate to the caller (logged there, reported to the board). Following is best effort: an
 * intern who is not a person in the project is reported as `follower: false` and the ticket still stands, because a ticket
 * without a follower is recoverable and a missing ticket is not. No retries here: the board button is the retry.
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

let setup: Promise<{ listId: number; groups: Record<TicketKind, number> }> | null = null;

/** The list and its two groups, found or created once per process. A failure clears the memo so the next call retries. */
export function ensureList(): Promise<{ listId: number; groups: Record<TicketKind, number> }> {
  if (!setup) {
    setup = (async () => {
      const b = BUCKET();
      const project = await bcGet<{ dock?: Dock[] }>(`/projects/${b}.json`);
      const todoset = (project.dock || []).find((d) => d.name === 'todoset');
      if (!todoset?.id) throw new Error(`Basecamp project ${b} has no to-dos tool`);
      const lists = await bcGetAll<Named>(`/buckets/${b}/todosets/${todoset.id}/todolists.json`);
      const list = byName(lists, LIST_NAME) ?? await bcPost<Named>(`/buckets/${b}/todosets/${todoset.id}/todolists.json`, {
        name: LIST_NAME, description: 'Tool and change requests from interns, after Ali or Kes approves them. One ticket per request.',
      });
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

/** The ticket already opened for this request in its group, open or completed. */
export async function findTicket(kind: TicketKind, requestId: string): Promise<string | null> {
  if (!requestId) return null;
  const { groups } = await ensureList();
  for (const completed of ['false', 'true']) {
    const todos = await bcGetAll<Todo>(`/buckets/${BUCKET()}/todolists/${groups[kind]}/todos.json?completed=${completed}`);
    const hit = todos.find((t) => String(t.description ?? '').includes(requestId));
    if (hit?.app_url) return hit.app_url;
  }
  return null;
}

/** The intern's person id in the internship project, matched by email. Null when they are not in it. */
export async function personIdFor(email: string): Promise<number | null> {
  const e = email.trim().toLowerCase();
  if (!e) return null;
  const people = await bcGetAll<{ id: number; email_address?: string }>(`/projects/${BUCKET()}/people.json`);
  return people.find((p) => String(p.email_address ?? '').toLowerCase() === e)?.id ?? null;
}

/** Opens one ticket in the kind's group, assigned and due, then makes the requester a follower (best effort). */
export async function openTicket(kind: TicketKind, input: { title: string; description: string; requesterEmail: string }, now = new Date()):
  Promise<{ url: string; follower: boolean }> {
  const { groups } = await ensureList();
  const made = await bcPost<Todo>(`/buckets/${BUCKET()}/todolists/${groups[kind]}/todos.json`, {
    content: input.title, description: input.description, assignee_ids: [ASSIGNEE()], due_on: dueOn(now),
  });
  if (!made?.app_url || !made.id) throw new Error('Basecamp did not return the new to-do.');
  let follower = false;
  try {
    const pid = await personIdFor(input.requesterEmail);
    if (pid) { await bcPut(`/buckets/${BUCKET()}/recordings/${made.id}/subscription.json`, { subscriptions: [pid] }); follower = true; }
  } catch (err) {
    console.warn(JSON.stringify({ level: 'warn', service: 'backend', event: 'intern_ticket_follower_failed',
      error_class: (err as Error)?.constructor?.name ?? 'UnknownError', context: { kind } }));
  }
  return { url: made.app_url, follower };
}

/** Test seam: forget the memoized list setup. */
export function resetForTests(): void { setup = null; }
