import { bcGet, bcGetAll, bcPost, bcUploadAttachment, bcUploadAttachmentStream } from '../../ops/basecampClient';

/**
 * Basecamp side of the same-night handoff (WL9.4). Defaults are the live team setup, each one
 * overridable by env so a sandbox or a new list never needs a code change:
 *  - bucket 49210714 (Colaberry Live), list 10496600129 (where the Ep 2 handoff to-do lives);
 *  - assignee Piyush Prajapati 53082893; mentioned Sohail Syed 47335940 (comma list allowed).
 */
export interface HandoffTarget { bucket: number; list: number; assignee: number | null; mentions: number[] }

const num = (v: string | undefined, d: number) => (v && /^\d+$/.test(v.trim()) ? Number(v) : d);
export function liveTarget(): HandoffTarget {
  return {
    bucket: num(process.env.WEEKLY_LIVE_HANDOFF_BUCKET, 49210714),
    list: num(process.env.WEEKLY_LIVE_HANDOFF_LIST, 10496600129),
    assignee: num(process.env.WEEKLY_LIVE_HANDOFF_ASSIGNEE, 53082893),
    mentions: (process.env.WEEKLY_LIVE_HANDOFF_MENTION ?? '47335940').split(',').map((s) => s.trim()).filter((s) => /^\d+$/.test(s)).map(Number),
  };
}

interface Todo { id: number; content: string }

/** The to-do with exactly this title in the list (open or done), else a new one. Never two. */
export async function findOrCreateTodo(t: HandoffTarget, title: string, due: string): Promise<{ id: number; created: boolean }> {
  return findOrCreateTodoWith(t, {
    title,
    due,
    description: '<div>The class video and the Zoom transcript are posted below as one comment the same night. The transcript is internal only.</div>',
    assigneeIds: t.assignee ? [t.assignee] : [],
  });
}

/**
 * The same find-before-create rule, for a to-do needing its own description and its own assignees.
 * The content work order goes to Piyush AND Sohail where the video to-do goes to Piyush alone, so the
 * assignees cannot come from the target.
 */
export async function findOrCreateTodoWith(
  t: HandoffTarget,
  p: { title: string; due: string; description: string; assigneeIds: number[] },
): Promise<{ id: number; created: boolean }> {
  const base = `/buckets/${t.bucket}/todolists/${t.list}/todos.json`;
  const [open, done] = await Promise.all([bcGetAll<Todo>(base), bcGetAll<Todo>(`${base}?completed=true`)]);
  const hit = [...open, ...done].find((x) => x.content.trim() === p.title);
  if (hit) return { id: hit.id, created: false };
  const made = await bcPost<Todo>(base, {
    content: p.title,
    description: p.description,
    assignee_ids: p.assigneeIds,
    notify: true,
    due_on: p.due,
  });
  return { id: made.id, created: true };
}

/** Everyone the content work order is assigned to: Piyush plus whoever is mentioned (Sohail). */
export function contentAssignees(t: HandoffTarget): number[] {
  return [...(t.assignee ? [t.assignee] : []), ...t.mentions].filter((id, i, a) => a.indexOf(id) === i);
}

/** The id of the to-do with exactly this title, open or done, or null. Creates nothing. */
export async function findTodoByTitle(t: HandoffTarget, title: string): Promise<number | null> {
  const base = `/buckets/${t.bucket}/todolists/${t.list}/todos.json`;
  const [open, done] = await Promise.all([bcGetAll<Todo>(base), bcGetAll<Todo>(`${base}?completed=true`)]);
  return [...open, ...done].find((x) => x.content.trim() === title)?.id ?? null;
}

/** Comments already on a to-do, so a marker check can refuse to post the same thing twice. */
export async function listComments(t: HandoffTarget, todoId: number): Promise<{ id: number; content: string }[]> {
  return bcGetAll<{ id: number; content: string }>(`/buckets/${t.bucket}/recordings/${todoId}/comments.json`);
}

/** A person's mention sgid. Throws when the id does not resolve, so a wrong id never posts silently. */
export async function personSgid(id: number): Promise<string> {
  const p = await bcGet<{ attachable_sgid?: string }>(`/people/${id}.json`);
  if (!p.attachable_sgid) throw new Error(`Basecamp person ${id} has no mention sgid`);
  return p.attachable_sgid;
}

export const uploadText = (name: string, text: string, type: string) => bcUploadAttachment(name, Buffer.from(text, 'utf8'), type);
export const uploadStream = bcUploadAttachmentStream;

export async function postComment(t: HandoffTarget, todoId: number, html: string): Promise<number> {
  const c = await bcPost<{ id: number }>(`/buckets/${t.bucket}/recordings/${todoId}/comments.json`, { content: html });
  return c.id;
}
