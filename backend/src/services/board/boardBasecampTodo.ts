/**
 * One of a staff member's own Basecamp to-dos, read in full (description and comments), for SYNAPSE on a SHARED Claude
 * account (CC-20261205-3e81, Ali 2026-12-05: "I need to be able to be logged in as Dhee's account but ... anyone else is able to
 * put their email and connect to it regardless of using the same claude code account").
 *
 * Why: a claude.ai Basecamp connector belongs to the Claude account, so on a shared account it reads (and posts) as whoever
 * plugged it in. SYNAPSE already lists each person's own to-dos from the mirror by their signed-in email (boardBasecampMine);
 * this gives the to-do's content the same way, so a Claude tab never needs a Basecamp connector at all.
 *
 * Who may read what: exactly the to-dos /api/board/basecamp/mine can return for this person (open, not dismissed, assigned to
 * them in the ops_bc_todos mirror). Anything else is NotYourTodo (404), whether it exists or not, so the answer never says
 * whether someone else's to-do exists. Reads only; nothing here writes to Basecamp.
 *
 * Failure modes handled:
 *   - the email is not a Basecamp person: NoBasecampPerson (from personIdFor), the route answers 404;
 *   - the to-do is not theirs, closed, dismissed or not in the mirror yet: NotYourTodo, 404;
 *   - the Basecamp people read, to-do read or comments read fails or times out (basecampClient has the timeout and capped
 *     retries): UpstreamUnavailable, 503, and nothing partial is returned;
 *   - the mirror read fails: thrown, the route answers 500 with one safe sentence.
 * Not handled: a to-do assigned to them minutes ago that the mirror has not synced yet (it reads as NotYourTodo until it does).
 */
import { QueryTypes } from 'sequelize';
import { personIdFor, sqlMineDeps, UpstreamUnavailable, type MineDeps } from './boardBasecampMine';

export class NotYourTodo extends Error { error_class = 'NotYourTodo'; }

export const MAX_DESC = 8000;
export const MAX_COMMENT = 2000;
export const MAX_COMMENTS = 30;

export interface TodoComment { who: string; at: string | null; text: string }
export interface TodoDetail {
  id: string; bucket: string; project: string | null; list: string | null; title: string; due: string | null; url: string;
  description: string; comments: TodoComment[]; more: number;
}

interface BcTodo { title?: string; content?: string; description?: string | null; due_on?: string | null; app_url?: string;
  parent?: { title?: string } | null; bucket?: { name?: string } | null }
interface BcComment { content?: string | null; created_at?: string | null; creator?: { name?: string } | null }

export interface TodoDeps {
  mine: MineDeps;
  /** True when the mirror says this open, not-dismissed to-do in this bucket is assigned to the person. */
  isAssigned(personId: string, bucket: string, id: string): Promise<boolean>;
  todo(bucket: string, id: string): Promise<BcTodo>;
  comments(bucket: string, id: string): Promise<BcComment[]>;
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'", apos: "'", nbsp: ' ' };

/** Basecamp rich text as plain text: block tags become line breaks, mentions keep the person's name, other tags go. */
export function htmlToText(html: string | null | undefined): string {
  return String(html ?? '')
    .replace(/<bc-attachment[^>]*content-type="application\/vnd\.basecamp\.mention"[^>]*>[\s\S]*?<figcaption>\s*([\s\S]*?)\s*<\/figcaption>[\s\S]*?<\/bc-attachment>/gi, '@$1')
    .replace(/<bc-attachment[^>]*filename="([^"]*)"[^>]*>[\s\S]*?<\/bc-attachment>/gi, '[file: $1]')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|h\d|blockquote|pre|tr)>/gi, '\n')
    .replace(/<li[^>]*>/gi, '- ')
    .replace(/<[^>]+>/g, '')
    .replace(/&(amp|lt|gt|quot|#39|apos|nbsp);/g, (_m, e: string) => ENTITIES[e])
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

const cut = (s: string, n: number) => (s.length > n ? s.slice(0, n) + ' [...]' : s);

/** Basecamp ids are digits only; anything else never reaches SQL or a Basecamp URL. */
export const ID = /^\d{1,14}$/;

export async function myTodoDetail(email: string, bucket: string, id: string, deps: TodoDeps = sqlTodoDeps): Promise<TodoDetail> {
  if (!ID.test(bucket) || !ID.test(id)) throw new NotYourTodo('Not a Basecamp to-do id');
  const personId = await personIdFor(email, deps.mine);
  if (!(await deps.isAssigned(personId, bucket, id))) throw new NotYourTodo('Not one of this person\'s open to-dos');
  let todo: BcTodo; let comments: BcComment[];
  try {
    [todo, comments] = await Promise.all([deps.todo(bucket, id), deps.comments(bucket, id)]);
  } catch (err) {
    const e = new UpstreamUnavailable('Basecamp to-do read failed');
    (e as { cause?: unknown }).cause = err;
    throw e;
  }
  const kept = comments.slice(-MAX_COMMENTS);
  return {
    id, bucket,
    project: todo.bucket?.name ?? null,
    list: todo.parent?.title ?? null,
    title: String(todo.title ?? todo.content ?? '').slice(0, 300),
    due: todo.due_on && /^\d{4}-\d{2}-\d{2}$/.test(todo.due_on) ? todo.due_on : null,
    url: `https://app.basecamp.com/3945211/buckets/${bucket}/todos/${id}`,
    description: cut(htmlToText(todo.description), MAX_DESC),
    comments: kept.map((c) => ({ who: String(c.creator?.name ?? 'Someone').slice(0, 120), at: c.created_at ?? null, text: cut(htmlToText(c.content), MAX_COMMENT) })),
    more: comments.length - kept.length,
  };
}

export const sqlTodoDeps: TodoDeps = {
  mine: sqlMineDeps,
  async isAssigned(personId, bucket, id) {
    const { sequelize } = await import('../../config/database');
    const rows = await sequelize.query<{ one: number }>(
      `SELECT 1 AS one FROM ops_bc_todos t
        WHERE CAST(t.bc_id AS text) = :id AND CAST(t.project_id AS text) = :bucket
          AND t.status = 'active' AND t.is_dismissed = false AND t.assignee_ids @> CAST(:ids AS jsonb)
        LIMIT 1`,
      { replacements: { id, bucket, ids: JSON.stringify([personId]) }, type: QueryTypes.SELECT },
    );
    return rows.length > 0;
  },
  async todo(bucket, id) {
    const { bcGet } = await import('../ops/basecampClient');
    return bcGet<BcTodo>(`/buckets/${bucket}/todos/${id}.json`);
  },
  async comments(bucket, id) {
    const { bcGetAll } = await import('../ops/basecampClient');
    return bcGetAll<BcComment>(`/buckets/${bucket}/recordings/${id}/comments.json`, { maxPages: 5 });
  },
};
