/**
 * A staff member's own open Basecamp to-dos, for the staff build of SYNAPSE (CC-20261201-4x3a, Ali 2026-12-04: staff
 * "should have the same tab as me ... once they get their email setup").
 *
 * Reads only. The rows come from the ops_bc_todos mirror (synced every few hours by bcSyncService), filtered to the
 * to-dos assigned to this person. The person is matched by EMAIL to a Basecamp person in the account, read once and
 * cached for an hour. Nothing here writes to Basecamp: staff act on a to-do through their own Basecamp sign-in, never
 * as Ali.
 *
 * Failure modes handled:
 *   - Basecamp people read fails or times out (basecampClient has the timeout and capped retries): UpstreamUnavailable,
 *     the route answers 503 and returns no rows. The cache is not poisoned by a failure.
 *   - The email is not a Basecamp person: NoBasecampPerson, the route answers 404.
 *   - The mirror read fails: thrown, the route answers 500 with one safe sentence.
 * Window (Ali 2026-12-05): "To-dos only show things that have been created or worked on in the past 30 days. After that rule
 * you can do the 500 on top of that." A to-do counts when Basecamp's created or updated time is within WINDOW_DAYS; the
 * 500 cap applies to what is left. The answer says how many older ones were left off, so the board can say so.
 * Not handled: a mirror that is hours stale (the sync owns freshness; each row carries no sync time to the board).
 */
import { QueryTypes } from 'sequelize';

export interface MineRow { id: string; bucket: string; project: string | null; list: string | null; title: string; due: string | null; url: string | null; touched: string | null }
export interface MineAnswer { todos: MineRow[]; days: number; older: number }
interface Person { id: number; email_address?: string | null }

export class NoBasecampPerson extends Error { error_class = 'NoBasecampPerson'; }
export class UpstreamUnavailable extends Error { error_class = 'UpstreamUnavailable'; }

export const CACHE_MS = 60 * 60 * 1000;
export const MAX_ROWS = 500;
export const WINDOW_DAYS = 30;
/**
 * Pages of /people.json to read (Basecamp serves ~90 people a page). The account has ~1,856 people, so the client's default of
 * 20 pages stopped at 1,795 and 3 of 15 staff got a false NoBasecampPerson (production verifier, 2026-12-04). 200 pages covers
 * ~18,000 people; if even that is hit, bcGetAll logs basecamp_pagination_capped.
 */
export const PEOPLE_MAX_PAGES = 200;

export interface MineDeps {
  people(): Promise<Person[]>;
  todosFor(personId: string, limit: number, days: number): Promise<MineRow[]>;
  olderCount(personId: string, days: number): Promise<number>;
  now(): number;
}

let cache: { at: number; people: Person[] } | null = null;
export function resetCacheForTests(): void { cache = null; }

const norm = (s: unknown) => String(s ?? '').trim().toLowerCase();

/** The Basecamp person id for an email, from the cached account people list. */
export async function personIdFor(email: string, deps: MineDeps): Promise<string> {
  if (!cache || deps.now() - cache.at > CACHE_MS) {
    let people: Person[];
    try { people = await deps.people(); } catch (err) {
      const e = new UpstreamUnavailable('Basecamp people read failed');
      (e as { cause?: unknown }).cause = err;
      throw e;
    }
    cache = { at: deps.now(), people };
  }
  const hit = cache.people.find((p) => norm(p.email_address) === norm(email));
  if (!hit) throw new NoBasecampPerson('No Basecamp person for this email');
  return String(hit.id);
}

export async function myOpenTodos(email: string, deps: MineDeps = sqlMineDeps): Promise<MineAnswer> {
  const id = await personIdFor(email, deps);
  const [todos, older] = await Promise.all([deps.todosFor(id, MAX_ROWS, WINDOW_DAYS), deps.olderCount(id, WINDOW_DAYS)]);
  return { todos, days: WINDOW_DAYS, older };
}

// Open, not dismissed, assigned to the person (bound :ids). RECENT: Basecamp created or updated within :days days; a to-do
// with neither time (GREATEST of two NULLs) counts as older.
const OPEN_MINE = `t.status = 'active' AND t.is_dismissed = false AND t.assignee_ids @> CAST(:ids AS jsonb)`;
const RECENT = `COALESCE(GREATEST(t.bc_created_at, t.bc_updated_at) >= NOW() - make_interval(days => CAST(:days AS int)), false)`;

export const sqlMineDeps: MineDeps = {
  async people() {
    const { bcGetAll } = await import('../ops/basecampClient');
    return bcGetAll<Person>('/people.json', { maxPages: PEOPLE_MAX_PAGES });
  },
  async todosFor(personId, limit, days) {
    const { sequelize } = await import('../../config/database');
    const rows = await sequelize.query<{ bc_id: string; project_id: string; project: string | null; todolist_name: string | null; title: string; due_on: string | Date | null; bc_app_url: string | null; touched: string | Date | null }>(
      `SELECT t.bc_id, t.project_id, p.name AS project, t.todolist_name, t.title, t.due_on, t.bc_app_url,
              GREATEST(t.bc_created_at, t.bc_updated_at) AS touched
         FROM ops_bc_todos t LEFT JOIN ops_bc_projects p ON p.bc_id = t.project_id
        WHERE ${OPEN_MINE} AND ${RECENT}
        ORDER BY t.due_on ASC NULLS LAST, t.bc_updated_at DESC
        LIMIT :limit`,
      { replacements: { ids: JSON.stringify([personId]), limit, days }, type: QueryTypes.SELECT },
    );
    return rows.map((r) => ({
      id: String(r.bc_id), bucket: String(r.project_id), project: r.project ?? null, list: r.todolist_name ?? null, title: String(r.title),
      due: r.due_on ? new Date(r.due_on).toISOString().slice(0, 10) : null, url: r.bc_app_url ?? null,
      touched: r.touched ? new Date(r.touched).toISOString() : null,
    }));
  },
  async olderCount(personId, days) {
    const { sequelize } = await import('../../config/database');
    const [r] = await sequelize.query<{ n: string | number }>(
      `SELECT COUNT(*) AS n FROM ops_bc_todos t WHERE ${OPEN_MINE} AND NOT (${RECENT})`,
      { replacements: { ids: JSON.stringify([personId]), days }, type: QueryTypes.SELECT },
    );
    return Number(r?.n ?? 0);
  },
  now: () => Date.now(),
};
