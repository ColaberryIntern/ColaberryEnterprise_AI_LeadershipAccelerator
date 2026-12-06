/**
 * bcSyncService — pulls all Basecamp projects → todolists → todos and
 * upserts them into ops_bc_todos. This is the read-mirror that the AI Ops
 * Command Center reads from.
 *
 * Design:
 *   - Idempotent: upsert by bc_id (BC's own todo id is our primary key).
 *   - No writes back to BC from this service. Push-back lives in the
 *     Workflow layer (separate module).
 *   - "Last sync" tracked in last_synced_at column. We never delete; if a
 *     todo disappears from BC we just leave the row.
 *
 * MVP target: 15 active projects × ~50 todos = ~750 rows. Polling every
 * 2 minutes is fine for that volume.
 *
 * Phase 1+: replace with /events.json incremental polling keyed by
 * `since` cursor (stored per project in an ops_sync_state table).
 */
import OpsBcTodo from '../../models/OpsBcTodo';
import OpsBcProject from '../../models/OpsBcProject';
import { sequelize } from '../../config/database';
import { getBcToken, refreshBcToken, isAuthError } from './basecampToken';
import { BC_RETRYABLE_STATUS, bcBackoffMs, bcPace, bcTimeoutMs, sleep } from './bcRetry';
import { reconcileAction, is404, type LiveTodoResult } from './bcReconcile';

// Projects with no BC activity (no todo updated, no project metadata
// touched) in this many days get auto-demoted out of the CB-managed set
// so they stop polluting the queue. Override via env if needed.
const CB_DORMANT_DAYS = Math.max(1, Number(process.env.OPS_CB_DORMANT_DAYS) || 30);

interface BcProject {
  id: number;
  name: string;
  description?: string | null;
  status: string;
  dock: Array<{ name: string; enabled: boolean; id: number; url: string }>;
}

interface BcTodoset {
  id: number;
  todolists_url: string;
}

interface BcTodolist {
  id: number;
  title: string;
  todos_url: string;
  app_url?: string;
}

interface BcTodo {
  id: number;
  title: string;
  content?: string;
  description?: string;
  status?: string;
  completed?: boolean;
  due_on?: string | null;
  assignees?: Array<{ id: number; name: string }>;
  creator?: { id: number; name: string };
  app_url?: string;
  created_at: string;
  updated_at: string;
}

const BC_ACCOUNT_ID = process.env.BASECAMP_ACCOUNT_ID || '3945211';
const BC_API = `https://3.basecampapi.com/${BC_ACCOUNT_ID}`;
const BC_USER_AGENT =
  process.env.BASECAMP_USER_AGENT || 'Colaberry AI Ops Command Center (ali@colaberry.com)';


function bcHeaders(token: string): Record<string, string> {
  return {
    Authorization: `Bearer ${token}`,
    'User-Agent': BC_USER_AGENT,
    Accept: 'application/json',
  };
}

// Resilient BC GET: refreshes the token from CCPP on a 401 (token rotation),
// and backs off + retries on a 429/503 (rate limit). Without the 429 handling
// the sync dropped hundreds of todolists per cycle when Basecamp throttled the
// burst, leaving the ops mirror incomplete.
const BC_MAX_RETRIES = 5;
async function bcGet<T>(url: string): Promise<T> {
  const u = url.startsWith('http') ? url : `${BC_API}${url}`;
  let refreshed = false;
  for (let attempt = 0; ; attempt++) {
    await bcPace(); // stay under BC's rate limit so 429s rarely happen at all
    // TIMEOUT FROM THE SHARED bcRetry HELPER, the same one `basecampClient.bcSend` uses, so
    // both Basecamp clients honour one `BC_TIMEOUT_MS` rather than drifting apart.
    //
    // Without it this request could hang indefinitely, and it sits INSIDE the retry loop — so a
    // single stalled connection stops the whole sync cycle rather than failing that page and
    // retrying. `basecampClient` has had this since it was written; this near-duplicate client
    // did not, which is the cost of there being two of them.
    const r = await fetch(u, {
      headers: bcHeaders(getBcToken()),
      signal: AbortSignal.timeout(bcTimeoutMs()),
    });
    if (isAuthError(r.status) && !refreshed) {
      await refreshBcToken();
      refreshed = true;
      continue;
    }
    if (BC_RETRYABLE_STATUS.has(r.status) && attempt < BC_MAX_RETRIES) {
      await sleep(bcBackoffMs(r.headers.get('Retry-After'), attempt));
      continue;
    }
    if (!r.ok) {
      const body = await r.text().catch(() => '');
      throw new Error(`BC GET ${u} -> ${r.status} ${body.slice(0, 200)}`);
    }
    return (await r.json()) as T;
  }
}

/**
 * Pull every page of a BC list endpoint. BC paginates via Link: <next>; rel="next"
 * but the simpler approach in this codebase is to read `?page=N` until empty.
 */
async function bcGetAll<T>(url: string): Promise<T[]> {
  const acc: T[] = [];
  for (let page = 1; page < 50; page++) {
    const sep = url.includes('?') ? '&' : '?';
    const pageUrl = `${url}${sep}page=${page}`;
    const data = await bcGet<T[]>(pageUrl);
    if (!Array.isArray(data) || data.length === 0) break;
    acc.push(...data);
    if (data.length < 15) break; // BC's typical page size cutoff
  }
  return acc;
}

export interface BcSyncResult {
  started_at: Date;
  finished_at: Date;
  projects_seen: number;
  todolists_seen: number;
  todos_seen: number;
  todos_inserted: number;
  todos_updated: number;
  todos_reconciled: number;
  todos_marked_done: number;
  /** Rows the reconcile pass found in the Basecamp trash or archive (CC-20261205-3e81). */
  todos_marked_trashed: number;
  errors: Array<{ stage: string; message: string }>;
}

// A Todo as returned by the account-wide recordings feed: the todo fields plus
// its project (bucket) and todolist (parent).
interface BcTodoRecording extends BcTodo {
  bucket: { id: number; name: string };
  parent: { id: number; type: string; title: string };
}

// Projects excluded from the ops mirror — high-volume data that doesn't belong
// in the "waiting on human" ops queue: "Center of Excellence" is student
// coursework (~26k todos) and "RMG Mortgage" is bulk project data (~2.4k todos).
// Matched by NAME so renamed/new ones are auto-excluded; override via env.
const EXCLUDE_PROJECT_NAME_RE = new RegExp(
  process.env.OPS_SYNC_EXCLUDE_NAME_RE || 'center of excellence|rmg mortgage',
  'i',
);
export function isExcludedProject(name?: string | null): boolean {
  return !!name && EXCLUDE_PROJECT_NAME_RE.test(name);
}

// Re-fetch a small overlap before the cursor so a todo updated right at the
// boundary (or under clock skew) is never missed; upserts are idempotent.
const SYNC_OVERLAP_MS = 10 * 60 * 1000;
// Safety cap on feed pages. Steady-state incremental stops far earlier (the
// first all-older page); this only bounds a one-time backfill of an empty mirror
// (a partial backfill just continues on the next run as the cursor advances).
const FEED_MAX_PAGES = 1200;

// High-water mark of what's already synced: max bc_updated_at in the mirror,
// minus an overlap. null when the mirror is empty (=> full backfill).
async function getSyncCursorMs(): Promise<number | null> {
  const [rows] = (await sequelize.query(
    'SELECT max(bc_updated_at) AS m FROM ops_bc_todos',
  )) as [Array<{ m: string | Date | null }>, unknown];
  const m = rows?.[0]?.m;
  return m ? new Date(m).getTime() - SYNC_OVERLAP_MS : null;
}

// Sweep the Todo recordings feed newest-updated-first, returning todos updated
// at/after sinceMs. Stops at the first page entirely older than the cursor (or
// the first empty page); sinceMs=null backfills up to FEED_MAX_PAGES pages.
export async function fetchUpdatedTodos(
  sinceMs: number | null,
  bucketIds?: number[],
): Promise<BcTodoRecording[]> {
  const out: BcTodoRecording[] = [];
  // Scope the feed to the real ops projects server-side so we never page through
  // the high-churn Center-of-Excellence (student) buckets just to skip them.
  const bucketParam = bucketIds && bucketIds.length ? `&bucket=${bucketIds.join(',')}` : '';
  for (let page = 1; page <= FEED_MAX_PAGES; page++) {
    const items = await bcGet<BcTodoRecording[]>(
      `/projects/recordings.json?type=Todo&sort=updated_at&direction=desc${bucketParam}&page=${page}`,
    );
    if (!Array.isArray(items) || items.length === 0) break;
    let anyFresh = false;
    for (const it of items) {
      if (!it.bucket?.id || !it.parent?.id) continue; // defensive
      // updated_at gates the loop, so still count an excluded item as "fresh"
      // (don't stop early); just don't sync it.
      const fresh = sinceMs == null || new Date(it.updated_at).getTime() >= sinceMs;
      if (fresh) anyFresh = true;
      if (fresh && !isExcludedProject(it.bucket.name)) out.push(it);
    }
    if (sinceMs != null && !anyFresh) break; // whole page older than cursor -> done
  }
  return out;
}

// Single-flight: a rate-limit-paced pass can exceed the 2-min cron interval.
// Without this guard the cron stacks concurrent passes that fight for the same
// rate-limit budget and never drain (observed 2026-06-16). A skipped tick is
// harmless — the next one re-syncs (upserts are idempotent by bc_id).
let bcSyncInFlight = false;

export async function runBcSync(): Promise<BcSyncResult> {
  if (bcSyncInFlight) {
    return {
      started_at: new Date(),
      finished_at: new Date(),
      projects_seen: 0,
      todolists_seen: 0,
      todos_seen: 0,
      todos_inserted: 0,
      todos_updated: 0,
      todos_reconciled: 0,
      todos_marked_done: 0,
      todos_marked_trashed: 0,
      errors: [{ stage: 'skipped', message: 'previous sync still in flight' }],
    };
  }
  bcSyncInFlight = true;
  try {
    return await runBcSyncInner();
  } finally {
    bcSyncInFlight = false;
  }
}

/**
 * Run one full sync pass. Safe to invoke concurrently — each upsert is
 * keyed on bc_id so duplicate writes converge to the same end state.
 */
async function runBcSyncInner(): Promise<BcSyncResult> {
  const result: BcSyncResult = {
    started_at: new Date(),
    finished_at: new Date(),
    projects_seen: 0,
    todolists_seen: 0,
    todos_seen: 0,
    todos_inserted: 0,
    todos_updated: 0,
    todos_reconciled: 0,
    todos_marked_done: 0,
    todos_marked_trashed: 0,
    errors: [],
  };

  // Token is resolved per-request inside bcGet (env token, with CCPP refresh +
  // retry on a 401), so a rotation no longer fails the sync. Surface a clear
  // auth error only if even the first resolve throws (no token anywhere).
  try {
    getBcToken();
  } catch (err: any) {
    result.errors.push({ stage: 'auth', message: err.message });
    result.finished_at = new Date();
    return result;
  }

  let projects: BcProject[];
  try {
    projects = await bcGetAll<BcProject>('/projects.json');
  } catch (err: any) {
    result.errors.push({ stage: 'list_projects', message: err.message });
    result.finished_at = new Date();
    return result;
  }
  result.projects_seen = projects.length;

  for (const project of projects) {
    if (isExcludedProject(project.name)) continue; // Center of Excellence = student data, not ops
    // Upsert project metadata so the UI can show the name (and so the
    // CB-managed filter has somewhere to live). is_cb_managed defaults to
    // true on first insert; subsequent syncs do NOT overwrite the flag —
    // Ali can toggle it manually later via a separate API.
    try {
      const existingProj = await OpsBcProject.findByPk(String(project.id));
      if (existingProj) {
        await existingProj.update({
          name: project.name,
          description: project.description || null,
          last_synced_at: new Date(),
        });
      } else {
        await OpsBcProject.create({
          bc_id: String(project.id),
          name: project.name,
          description: project.description || null,
          is_cb_managed: true,
          weight: 1.0,
          last_synced_at: new Date(),
        } as any);
      }
    } catch (err: any) {
      result.errors.push({
        stage: `project_upsert:${project.id}`,
        message: err.message,
      });
    }

  }

  // Incremental todo sync. Re-walking every project -> todoset -> todolist ->
  // todo is ~2500 BC calls for the ~30k-todo mirror, which at BC's ~5 req/s
  // rate limit is ~20 min/pass. Instead we sweep Basecamp's account-wide Todo
  // recordings feed (newest-updated first) and stop at the last-synced cursor,
  // so a steady-state pass touches only the handful of todos changed since the
  // last run (seconds). Each feed item carries its project (bucket) and todolist
  // (parent), so it upserts exactly as the walk did. An empty mirror (null
  // cursor) backfills everything once.
  try {
    const cursorMs = await getSyncCursorMs();
    const includeBuckets = projects.filter((p) => !isExcludedProject(p.name)).map((p) => p.id);
    const todos = await fetchUpdatedTodos(cursorMs, includeBuckets);
    result.todos_seen += todos.length;
    for (const t of todos) {
      try {
        const res = await upsertTodo(t.bucket.id, t.parent.id, t.parent.title, t);
        if (res === 'inserted') result.todos_inserted++;
        else if (res === 'updated') result.todos_updated++;
      } catch (err: any) {
        result.errors.push({ stage: `upsert:${t.id}`, message: err.message });
      }
    }
  } catch (err: any) {
    result.errors.push({ stage: 'recordings_todos', message: err.message });
  }

  // Auto-detect dormant projects: if a project has zero todos with
  // bc_updated_at in the last CB_DORMANT_DAYS days, flip is_cb_managed=false.
  // Revives any previously-dormant project that now has fresh activity.
  try {
    await sequelize.query(
      `UPDATE ops_bc_projects p
          SET is_cb_managed = sub.has_recent_activity,
              updated_at = NOW()
         FROM (
           SELECT p.bc_id,
                  EXISTS (
                    SELECT 1 FROM ops_bc_todos t
                     WHERE t.project_id = p.bc_id
                       AND t.status = 'active'
                       AND t.bc_updated_at >= NOW() - (:dormant_days || ' days')::interval
                  ) AS has_recent_activity
             FROM ops_bc_projects p
         ) sub
        WHERE p.bc_id = sub.bc_id
          AND p.is_cb_managed <> sub.has_recent_activity`,
      { replacements: { dormant_days: CB_DORMANT_DAYS } },
    );
  } catch (err: any) {
    result.errors.push({ stage: 'cb_managed_autodetect', message: err.message });
  }

  // Completion reconcile (Layer 2): self-heal stale 'active' rows the feed
  // sweep can never re-see once they are completed.
  try {
    await reconcileCompletions(result);
  } catch (err: any) {
    result.errors.push({ stage: 'reconcile', message: err.message });
  }

  result.finished_at = new Date();
  return result;
}

// ---------------------------------------------------------------------------
// Completion reconcile (Layer 2)
//
// The incremental feed sweep above only SEES a todo while it is active in the
// recordings feed; once completed, Basecamp stops surfacing it, so the row
// keeps status='active' forever and - being overdue - floats to the TOP of the
// ATA / ops queues (observed 2026-07-10: the top items of Ali's digest were all
// already completed). This pass re-verifies a bounded batch of the STALEST
// active rows per tick against live Basecamp and flips the ones that are
// actually completed (or 404-gone). Over successive ticks it rotates through the
// whole active set, so completions are caught within ~(active_rows / batch)
// ticks and the mirror self-heals - which also clears any existing backlog with
// no one-off migration. Bounded + rate-limited (reuses bcGet pacing/retry) and
// conservative: a row is only ever flipped on a positive completed=true, a trashed/archived status, or a 404.
//
// Tunable via env: OPS_RECONCILE_BATCH (rows/tick, default 60; 0 disables the
// pass), OPS_RECONCILE_MIN_AGE_MIN (skip rows synced within N minutes, def 120).
// ---------------------------------------------------------------------------
const RECONCILE_BATCH = Math.max(0, Number(process.env.OPS_RECONCILE_BATCH ?? 60));
const RECONCILE_MIN_AGE_MIN = Math.max(0, Number(process.env.OPS_RECONCILE_MIN_AGE_MIN ?? 120));

interface StaleRow {
  bc_id: string;
  project_id: string;
}

async function reconcileCompletions(result: BcSyncResult): Promise<void> {
  if (RECONCILE_BATCH === 0) return; // kill switch

  let rows: StaleRow[];
  try {
    const [r] = (await sequelize.query(
      `SELECT bc_id, project_id
         FROM ops_bc_todos
        WHERE status = 'active'
          AND last_synced_at < NOW() - (:age_min || ' minutes')::interval
        ORDER BY last_synced_at ASC NULLS FIRST
        LIMIT :batch`,
      { replacements: { age_min: RECONCILE_MIN_AGE_MIN, batch: RECONCILE_BATCH } },
    )) as [StaleRow[], unknown];
    rows = r;
  } catch (err: any) {
    result.errors.push({ stage: 'reconcile_query', message: err.message });
    return;
  }

  for (const row of rows) {
    let live: LiveTodoResult;
    try {
      const todo = await bcGet<BcTodo>(`/buckets/${row.project_id}/todos/${row.bc_id}.json`);
      live = { ok: true, completed: !!todo.completed, status: todo.status };
    } catch (err: any) {
      live = { ok: false, notFound: is404(err && err.message) };
    }

    const action = reconcileAction(live);
    if (action === 'skip') continue; // transient error -> leave for a later tick
    result.todos_reconciled++;
    try {
      const status = action === 'mark_completed' ? 'completed' : action === 'mark_trashed' ? 'trashed' : action === 'mark_archived' ? 'archived' : null;
      const patch = status ? { status, last_synced_at: new Date() } : { last_synced_at: new Date() };
      await OpsBcTodo.update(patch as any, { where: { bc_id: row.bc_id } });
      if (action === 'mark_completed') result.todos_marked_done++;
      else if (status) result.todos_marked_trashed++;
    } catch (err: any) {
      result.errors.push({ stage: `reconcile_update:${row.bc_id}`, message: err.message });
    }
  }
}

async function upsertTodo(
  projectId: number,
  todolistId: number,
  todolistName: string,
  todo: BcTodo,
): Promise<'inserted' | 'updated' | 'noop'> {
  const assigneeIds = (todo.assignees || []).map((a) => String(a.id));
  const status = todo.completed ? 'completed' : (todo.status || 'active');
  const now = new Date();

  const payload = {
    bc_id: String(todo.id),
    project_id: String(projectId),
    todolist_id: String(todolistId),
    todolist_name: todolistName,
    title: todo.title || '(untitled)',
    description: todo.description || todo.content || null,
    status,
    due_on: todo.due_on ? new Date(todo.due_on) : null,
    assignee_ids: assigneeIds,
    bc_creator_id: todo.creator ? String(todo.creator.id) : null,
    bc_app_url: todo.app_url || null,
    bc_created_at: new Date(todo.created_at),
    bc_updated_at: new Date(todo.updated_at),
    last_synced_at: now,
  };

  const existing = await OpsBcTodo.findByPk(payload.bc_id);
  if (existing) {
    await existing.update(payload);
    return 'updated';
  }
  await OpsBcTodo.create({ ...payload, category: 'unscored', downstream_blocked_count: 0 } as any);
  return 'inserted';
}
