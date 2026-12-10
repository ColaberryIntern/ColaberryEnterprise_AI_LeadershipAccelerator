/**
 * intakeProgressStore (EI4b, CC-20261205-sch1): the reads and writes behind IntakeProgressPoster, and its production deps.
 *
 * Table intake_progress_cursor: lazy and additive (CREATE TABLE IF NOT EXISTS on first use), one row per intake the poster
 * has scanned: last_activity_at (the read cursor: it moves only past rows posted, folded or not postable), last_digest_on,
 * fail_runs (the failure streak behind "Basecamp updates paused"), overflow (posts waiting on the hourly cap) and unsure
 * (keys whose post timed out and was not seen; looked up before they are posted again).
 * Claims live in intake_bc_events (intakeBcEvents.ts, shared with 📤 Post Brief); this poster's keys start with tab:,
 * cc_ready:, fold:, digest: or f: (a folded event), so Post Brief's 'brief:' keys are never counted or read as its own.
 * Failure: every query has a 10 s timeout; an error propagates to the poster, which skips that intake for the run.
 */
import { QueryTypes } from 'sequelize';
import { within as withinBudget, FeedTimeout } from '../board/bcTimeBudget';
import { INTAKE_BC_EVENTS_DDL, intakeBcEvents, type IntakeQ } from './intakeBcEvents';
import { intakeTabActivity } from './intakeTabActivity';
import type { IntakeCursor, IntakeProgressDeps, ProgressIntake } from './intakeProgressPoster';

export const INTAKE_CURSOR_DDL = `CREATE TABLE IF NOT EXISTS intake_progress_cursor (
  intake_id uuid PRIMARY KEY, last_activity_at timestamptz, last_digest_on text, fail_runs integer NOT NULL DEFAULT 0,
  overflow boolean NOT NULL DEFAULT false, unsure text[] NOT NULL DEFAULT '{}', updated_at timestamptz NOT NULL DEFAULT NOW())`;
/** An intake is scanned while it has tab activity this recent, or a demo build that may become ready. */
export const ACTIVE_WINDOW_MS = 2 * 86_400_000;
const POSTER_KEYS = `(event_key LIKE 'tab:%' OR event_key LIKE 'cc_ready:%' OR event_key LIKE 'fold:%' OR event_key LIKE 'digest:%')`;
const TIMEOUT_MS = 10_000;

const defaultQ: IntakeQ = async <T>(sql: string, replacements: Record<string, unknown>, type: 'select' | 'raw' = 'select') => {
  const { sequelize } = await import('../../config/database');
  const r = await sequelize.query(sql, { replacements, type: type === 'select' ? QueryTypes.SELECT : QueryTypes.RAW });
  return (type === 'select' ? r : (r as unknown as [T[]])[0]) as T[];
};
const iso = (v: unknown): string | null => { if (!v) return null; const d = new Date(v as string); return Number.isNaN(d.getTime()) ? null : d.toISOString(); };

let ready: Promise<void> | null = null;
/** Tests only. */
export function resetIntakeProgressSchema(): void { ready = null; }

/** frontendUrl: the site the Customer record link points at (FRONTEND_URL); null leaves the link out of every post. */
export function intakeProgressStore(q: IntakeQ = defaultQ, bucket: string | null = null, frontendUrl: string | null = null) {
  const recordUrl = (id: string): string | null => (frontendUrl ? `${frontendUrl.replace(/\/+$/, '')}/admin/enterprise-clients/${id}` : null);
  const within = <T>(p: Promise<T>): Promise<T> => withinBudget(p, TIMEOUT_MS, () => new FeedTimeout('intake progress query timed out'));
  const ensure = async (): Promise<void> => {
    if (!ready) ready = (async () => { await within(q(INTAKE_CURSOR_DDL, {}, 'raw')); await within(q(INTAKE_BC_EVENTS_DDL, {}, 'raw')); })()
      .catch((err) => { ready = null; throw err; });
    await ready;
  };
  return {
    /** Intakes with a Basecamp list, not signed or lost, and either recent tab activity or a demo build started. */
    async intakes(now: Date): Promise<ProgressIntake[]> {
      if (!bucket) return [];
      const active = await intakeTabActivity(q).activeSince(new Date(now.getTime() - ACTIVE_WINDOW_MS).toISOString());
      const rows = await within(q<{ id: string; bc_todolist_id: string; understanding_id: string | null; company: string | null }>(
        `SELECT id, bc_todolist_id, understanding_id, company FROM enterprise_intakes
          WHERE bc_todolist_id IS NOT NULL AND signed_at IS NULL AND lost_at IS NULL
            AND (demo_started_at IS NOT NULL ${active.length ? 'OR id IN (:active)' : ''})
          ORDER BY id LIMIT 200`, active.length ? { active } : {}));
      return rows.map((r) => ({ id: String(r.id), bucket, listId: String(r.bc_todolist_id), understandingId: r.understanding_id ? String(r.understanding_id) : null,
        company: r.company ? String(r.company) : null, recordUrl: recordUrl(String(r.id)) }));
    },
    async cursor(intakeId: string): Promise<IntakeCursor | null> {
      await ensure();
      const [r] = await within(q<{ last_activity_at: unknown; last_digest_on: string | null; fail_runs: number; overflow: boolean; unsure: string[] | null }>(
        `SELECT last_activity_at, last_digest_on, fail_runs, overflow, unsure FROM intake_progress_cursor WHERE intake_id = :intakeId`, { intakeId }));
      return r ? { lastActivityAt: iso(r.last_activity_at), lastDigestOn: r.last_digest_on, failures: Number(r.fail_runs) || 0, overflow: !!r.overflow, unsure: r.unsure ?? [] } : null;
    },
    async saveCursor(intakeId: string, c: IntakeCursor): Promise<void> {
      await ensure();
      await within(q(`INSERT INTO intake_progress_cursor (intake_id, last_activity_at, last_digest_on, fail_runs, overflow, unsure, updated_at)
        VALUES (:intakeId, :at, :digest, :fails, :overflow, ARRAY(SELECT jsonb_array_elements_text(CAST(:unsure AS jsonb))), NOW())
        ON CONFLICT (intake_id) DO UPDATE SET last_activity_at = EXCLUDED.last_activity_at, last_digest_on = EXCLUDED.last_digest_on,
          fail_runs = EXCLUDED.fail_runs, overflow = EXCLUDED.overflow, unsure = EXCLUDED.unsure, updated_at = NOW()`,
      { intakeId, at: c.lastActivityAt, digest: c.lastDigestOn, fails: c.failures, overflow: c.overflow, unsure: JSON.stringify(c.unsure) }, 'raw'));
    },
    async handledKeys(intakeId: string): Promise<Set<string>> {
      await ensure();
      const rows = await within(q<{ event_key: string }>(`SELECT event_key FROM intake_bc_events WHERE intake_id = :intakeId
        AND (${POSTER_KEYS.slice(1, -1)} OR event_key LIKE 'f:%')`, { intakeId }));
      return new Set(rows.map((r) => r.event_key));
    },
    async recentPosts(intakeId: string, since: string): Promise<number> {
      await ensure();
      const r = await within(q<{ n: string | number }>(`SELECT count(*) AS n FROM intake_bc_events
        WHERE intake_id = :intakeId AND ${POSTER_KEYS} AND posted_at > :since`, { intakeId, since }));
      return Number(r[0]?.n ?? 0);
    },
    /** The poster's failure streak per intake (the "Basecamp updates paused" flag). Missing → 0. */
    async failures(intakeIds: readonly string[]): Promise<Map<string, number>> {
      if (!intakeIds.length) return new Map();
      await ensure();
      const rows = await within(q<{ intake_id: string; fail_runs: number }>(`SELECT intake_id, fail_runs FROM intake_progress_cursor
        WHERE intake_id IN (:ids)`, { ids: [...intakeIds] }));
      return new Map(rows.map((r) => [String(r.intake_id), Number(r.fail_runs) || 0]));
    },
  };
}

/** The production deps: this store, intake_bc_events claims, ops basecampClient (as Ali, identity confirmed first). */
/** q: tests only (a fake query runner); production uses the shared sequelize. */
export function defaultIntakeProgressDeps(env: NodeJS.ProcessEnv = process.env, q: IntakeQ = defaultQ): IntakeProgressDeps {
  const project = String(env.BASECAMP_ENTERPRISE_INTAKE_PROJECT_ID ?? '').trim() || null;
  const s = intakeProgressStore(q, project, String(env.FRONTEND_URL ?? '').trim() || null);
  const events = intakeBcEvents();
  const comments = (i: ProgressIntake) => `/buckets/${i.bucket}/recordings/${i.listId}/comments.json`;
  return {
    enabled: () => String(env.INTAKE_PROGRESS_POSTS ?? '').trim().toLowerCase() !== 'off',
    intakes: () => s.intakes(new Date()),
    cursor: (id) => s.cursor(id),
    saveCursor: (id, c) => s.saveCursor(id, c),
    activity: (id, since) => intakeTabActivity().since(id, since),
    async ccReady(i) {
      if (!i.understandingId) return null;
      const { clientDemoStatus } = await import('../sbp/clientDemo');
      const st = await clientDemoStatus(i.understandingId, { links: false });
      return st.state === 'ready' && st.project_id ? String(st.project_id) : null;
    },
    handledKeys: (id) => s.handledKeys(id),
    recentPosts: (id, since) => s.recentPosts(id, since),
    claim: (id, k) => events.claim(id, k),
    release: (id, k) => events.release(id, k),
    post: async (i, html) => { await (await import('../ops/basecampClient')).bcPost(comments(i), { content: html }); },
    findMarker: async (i, marker) => (await (await import('../ops/basecampClient')).bcGetAll<{ content?: string }>(comments(i)))
      .some((c) => String(c?.content ?? '').includes(marker)),
    identity: async () => (await import('../board/govProgressStore')).progressIdentity(),
    now: () => new Date(),
    log(level, event, context, errorClass) {
      const line = JSON.stringify({ timestamp: new Date().toISOString(), level, service: 'backend', event,
        outcome: level === 'info' ? 'success' : 'failure', ...(errorClass ? { error_class: errorClass } : {}), context });
      // eslint-disable-next-line no-console
      (level === 'error' ? console.error : level === 'warn' ? console.warn : console.log)(line);
    },
  };
}
