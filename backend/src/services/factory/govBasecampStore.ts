/**
 * govBasecampStore (GV3.3): the once-only ledger for gov Basecamp writes, table gov_basecamp_events.
 *
 * One row per (project_id, event_key). claim() is INSERT ... ON CONFLICT DO NOTHING BEFORE the Basecamp write; the row
 * is marked done (with the Basecamp id) only AFTER the write stands. A failed write releases (deletes) the row, so
 * firing the event again retries it; nothing partial is ever marked done.
 *
 *   claimed    this caller inserted the row and must do the write (nothing with this key can have been posted yet)
 *   reclaimed  this caller took over a STALE pending row and must do the write; the earlier holder's write may have
 *              landed, so the runner looks for its marker first (GP4 attempt 4: only then)
 *   done     the write already landed: post nothing
 *   busy     another caller holds a fresh pending row and is mid-write: post nothing, it will finish
 *
 * A process killed mid-write leaves a pending row; after STALE_MINUTES the next fire takes it over (and the runner's
 * marker check finds the comment if Basecamp did create it). Table: additive and lazy (CREATE TABLE IF NOT EXISTS on
 * first use, the govAssignRuns pattern), read by nothing else. Database errors propagate; the runner logs them.
 */
import { QueryTypes } from 'sequelize';

export const STALE_MINUTES = 5;
export type ClaimResult = 'claimed' | 'reclaimed' | 'done' | 'busy';
/** Did this caller win the claim (fresh or taken over)? */
export const won = (c: ClaimResult): boolean => c === 'claimed' || c === 'reclaimed';

export interface GovBcEventStore {
  claim: (projectId: string, key: string) => Promise<ClaimResult>;
  markDone: (projectId: string, key: string, bcId: string | null) => Promise<void>;
  release: (projectId: string, key: string) => Promise<void>;
  /** The Basecamp id stored with a done row (the needs to-do), or null. */
  bcId: (projectId: string, key: string) => Promise<string | null>;
}

/** Runs one statement and returns its rows. Injected in tests. */
export type Query = <T>(sql: string, replacements: Record<string, unknown>) => Promise<T[]>;

export const CREATE_SQL = `CREATE TABLE IF NOT EXISTS gov_basecamp_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), project_id text NOT NULL, event_key text NOT NULL,
  status text NOT NULL DEFAULT 'pending', bc_id text,
  created_at timestamptz NOT NULL DEFAULT NOW(), updated_at timestamptz NOT NULL DEFAULT NOW(),
  CONSTRAINT gov_basecamp_events_once UNIQUE (project_id, event_key))`;

let ready: Promise<void> | null = null;
async function defaultQuery(): Promise<Query> {
  const { sequelize } = await import('../../config/database');
  if (!ready) ready = sequelize.query(CREATE_SQL).then(() => undefined).catch((err) => { ready = null; throw err; });
  await ready;
  return async <T>(sql: string, replacements: Record<string, unknown>) =>
    (await sequelize.query(sql, { replacements, type: QueryTypes.SELECT })) as unknown as T[];
}

/** The store over Postgres (or an injected query, for tests). */
export function sqlGovBcEventStore(inject?: Query): GovBcEventStore {
  const q = async (): Promise<Query> => inject ?? defaultQuery();
  return {
    async claim(projectId, key) {
      const run = await q();
      const ins = await run<{ id: string }>(`INSERT INTO gov_basecamp_events (project_id, event_key) VALUES (:projectId, :key)
        ON CONFLICT (project_id, event_key) DO NOTHING RETURNING id`, { projectId, key });
      if (ins.length) return 'claimed';
      const taken = await run<{ id: string }>(`UPDATE gov_basecamp_events SET updated_at = NOW()
        WHERE project_id = :projectId AND event_key = :key AND status = 'pending'
          AND updated_at < NOW() - make_interval(mins => :stale) RETURNING id`, { projectId, key, stale: STALE_MINUTES });
      if (taken.length) return 'reclaimed';
      const row = await run<{ status: string }>(`SELECT status FROM gov_basecamp_events WHERE project_id = :projectId AND event_key = :key`,
        { projectId, key });
      // Released between our INSERT and SELECT: the caller may fire again; reporting busy posts nothing twice.
      return row[0]?.status === 'done' ? 'done' : 'busy';
    },
    async markDone(projectId, key, bcId) {
      const run = await q();
      await run(`UPDATE gov_basecamp_events SET status = 'done', bc_id = :bcId, updated_at = NOW()
        WHERE project_id = :projectId AND event_key = :key RETURNING id`, { projectId, key, bcId });
    },
    async release(projectId, key) {
      const run = await q();
      await run(`DELETE FROM gov_basecamp_events WHERE project_id = :projectId AND event_key = :key AND status = 'pending' RETURNING id`,
        { projectId, key });
    },
    async bcId(projectId, key) {
      const run = await q();
      const row = await run<{ bc_id: string | null }>(`SELECT bc_id FROM gov_basecamp_events
        WHERE project_id = :projectId AND event_key = :key AND status = 'done'`, { projectId, key });
      return row[0]?.bc_id ?? null;
    },
  };
}
