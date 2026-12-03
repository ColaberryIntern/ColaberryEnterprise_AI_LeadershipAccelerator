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
  const base = `/buckets/${t.bucket}/todolists/${t.list}/todos.json`;
  const [open, done] = await Promise.all([bcGetAll<Todo>(base), bcGetAll<Todo>(`${base}?completed=true`)]);
  const hit = [...open, ...done].find((x) => x.content.trim() === title);
  if (hit) return { id: hit.id, created: false };
  const made = await bcPost<Todo>(base, {
    content: title,
    description: '<div>The class video and the Zoom transcript are posted below as one comment the same night. The transcript is internal only.</div>',
    assignee_ids: t.assignee ? [t.assignee] : [],
    notify: true,
    due_on: due,
  });
  return { id: made.id, created: true };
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
