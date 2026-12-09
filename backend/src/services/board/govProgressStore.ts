import { QueryTypes } from 'sequelize';
import type { Activity, Cursor, DoneTab, ProgressContract, ProgressDeps } from './govProgressPoster';
import type { ProgressRow } from './govProgressFlags';
import { WORK_TABS_DDL } from './govWorkTabsDdl';

/**
 * govProgressStore (GP4, CC-20261205-sch1): the database side of the gov progress poster.
 *   - gov_progress_cursor (lazy, additive; created on first use): one row per contract, the poster's cursor.
 *   - the activity readers (gov_work_tabs, gov_proposal_document_versions, gov_proposal_document_gaps, gov_source_bundles),
 *     names from platform_identities. Titles and names only: no document content, gap text or file name is read.
 *   - progressRow: what the contract record needs for its two flags (last activity across the four sources + the
 *     poster's failure streak).
 * Every read is bounded (LIMIT) and raced against READ_TIMEOUT_MS. A failed read throws: the poster skips that contract
 * this run (logged); the record treats its flags as unknown.
 */
const READ_TIMEOUT_MS = 10_000;
const LIMIT = 200;

type Q = <T>(sql: string, replacements: Record<string, unknown>) => Promise<T[]>;
/** GP4 attempt 2: one queue card's flag inputs. working = not submitted and no outcome yet (stale only then). */
export interface ProgressCardRow extends ProgressRow { projectId: string; working: boolean }

async function within<T>(p: Promise<T>): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const t = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(Object.assign(new Error('gov progress read timed out'), { name: 'TimeoutError' })), READ_TIMEOUT_MS);
    timer.unref?.();
  });
  try { return await Promise.race([p, t]); } finally { if (timer) clearTimeout(timer); }
}

const defaultQ: Q = async <T>(sql: string, replacements: Record<string, unknown>) => {
  const { sequelize } = await import('../../config/database');
  return within(sequelize.query(sql, { replacements, type: QueryTypes.SELECT }) as Promise<T[]>);
};

export const CURSOR_DDL = `CREATE TABLE IF NOT EXISTS gov_progress_cursor (
  delivery_project_id uuid PRIMARY KEY, last_scan_at timestamptz NOT NULL, last_activity_at timestamptz,
  last_digest_on text, done_tabs text[] NOT NULL DEFAULT '{}', overflow boolean NOT NULL DEFAULT false,
  failures integer NOT NULL DEFAULT 0, updated_at timestamptz NOT NULL DEFAULT NOW())`;
/** GP4 attempt 4: the keys whose post may have landed (govProgressPoster 'unsure'). Additive; a table made before it gets it here. */
export const CURSOR_UNSURE_DDL = `ALTER TABLE gov_progress_cursor ADD COLUMN IF NOT EXISTS unsure text[] NOT NULL DEFAULT '{}'`;

let ready: Promise<void> | null = null;
async function ensureCursorTable(q: Q): Promise<void> {
  // gov_work_tabs is lazy too (govWorkTabsDdl.ts): ensured here, or every read that names it fails 42P01 until a tab is opened.
  if (!ready) ready = (async () => { await q(CURSOR_DDL, {}); await q(CURSOR_UNSURE_DDL, {}); for (const sql of WORK_TABS_DDL) await q(sql, {}); })().catch((err) => { ready = null; throw err; });
  await ready;
}
/** Tests only. */
export function resetProgressSchema(): void { ready = null; }

const iso = (v: unknown): string => new Date(v as string).toISOString();

interface CursorRow { last_scan_at: string; last_activity_at: string | null; last_digest_on: string | null; done_tabs: string[] | null; overflow: boolean; failures: number; unsure?: string[] | null }

/** In progress = a gov ticket, no external submission yet, outcome still 'pending' (gov_submission.outcome is NOT NULL
 * DEFAULT 'pending', so a row that exists but is undecided must still count; no row at all counts too). Retired drops out. */
export function progressStore(q: Q = defaultQ) {
  const names = async (ids: string[], emails: string[]): Promise<Map<string, string>> => {
    const out = new Map<string, string>();
    if (!ids.length && !emails.length) return out;
    const rows = await q<{ id: string; email: string | null; name: string | null }>(`SELECT id::text AS id, lower(primary_email) AS email, display_name AS name
        FROM platform_identities WHERE ${ids.length ? 'id::text IN (:ids)' : 'false'} OR ${emails.length ? 'lower(primary_email) IN (:emails)' : 'false'} LIMIT ${LIMIT}`,
    { ids: ids.length ? ids : [''], emails: emails.length ? emails : [''] });
    for (const r of rows) { const n = String(r.name || '').trim(); if (!n) continue; out.set(r.id, n); if (r.email) out.set(r.email, n); }
    return out;
  };
  const first = (n: string | undefined, fallback: string | null) => (n ? n.split(/\s+/)[0] : fallback);

  return {
    async contracts(): Promise<ProgressContract[]> {
      const rows = await q<{ project_id: string; title: string; ticket_id: string; bucket: string; todo_id: string }>(`SELECT t.subject_id AS project_id,
          p.name AS title, t.id::text AS ticket_id, t.bucket, t.todo_id
        FROM board_tickets t JOIN delivery_projects p ON p.id::text = t.subject_id
        LEFT JOIN gov_submission s ON s.delivery_project_id::text = t.subject_id
        WHERE t.subject_type = 'gov' AND s.externally_submitted_at IS NULL AND COALESCE(s.outcome, 'pending') = 'pending'
        ORDER BY t.created_at LIMIT ${LIMIT}`, {});
      const { withoutRetired, sqlRetiredIds } = await import('./govRetired');
      const list = rows.map((r) => ({ projectId: String(r.project_id), title: String(r.title), ticket: { id: String(r.ticket_id), bucket: String(r.bucket), todoId: String(r.todo_id) } }));
      return withoutRetired(list, (c) => c.projectId, (ids) => sqlRetiredIds(ids));
    },
    async cursor(projectId: string): Promise<Cursor | null> {
      await ensureCursorTable(q);
      const r = (await q<CursorRow>(`SELECT last_scan_at, last_activity_at, last_digest_on, done_tabs, overflow, failures, unsure
          FROM gov_progress_cursor WHERE delivery_project_id = :projectId`, { projectId }))[0];
      return r ? { lastScanAt: iso(r.last_scan_at), lastActivityAt: r.last_activity_at ? iso(r.last_activity_at) : null, lastDigestOn: r.last_digest_on,
        doneTabs: Array.isArray(r.done_tabs) ? r.done_tabs : [], overflow: !!r.overflow, failures: Number(r.failures) || 0,
        unsure: Array.isArray(r.unsure) ? r.unsure : [] } : null;
    },
    async saveCursor(projectId: string, c: Cursor): Promise<void> {
      await ensureCursorTable(q);
      await q(`INSERT INTO gov_progress_cursor (delivery_project_id, last_scan_at, last_activity_at, last_digest_on, done_tabs, overflow, failures, unsure, updated_at)
          VALUES (:projectId, :lastScanAt, :lastActivityAt, :lastDigestOn, string_to_array(:doneTabs, ','), :overflow, :failures, string_to_array(:unsure, ','), NOW())
        ON CONFLICT (delivery_project_id) DO UPDATE SET last_scan_at = EXCLUDED.last_scan_at, last_activity_at = EXCLUDED.last_activity_at,
          last_digest_on = EXCLUDED.last_digest_on, done_tabs = EXCLUDED.done_tabs, overflow = EXCLUDED.overflow, failures = EXCLUDED.failures, unsure = EXCLUDED.unsure, updated_at = NOW()`,
      { projectId, lastScanAt: c.lastScanAt, lastActivityAt: c.lastActivityAt, lastDigestOn: c.lastDigestOn,
        doneTabs: c.doneTabs.join(','), overflow: c.overflow, failures: c.failures, unsure: (c.unsure ?? []).join(',') });
    },
    async activity(projectId: string, since: string): Promise<Activity[]> {
      await ensureCursorTable(q); // gov_work_tabs may not exist yet (govWorkTabsDdl.ts)
      const p = { projectId, since };
      const [tabs, versions, gaps, bundles] = await Promise.all([
        q<{ id: string; at: string; who: string; tab: string }>(`SELECT id::text AS id, opened_at AS at, lower(opened_by) AS who, tab FROM gov_work_tabs
            WHERE delivery_project_id = :projectId AND opened_at >= :since ORDER BY opened_at LIMIT ${LIMIT}`, p),
        q<{ id: string; at: string; who: string | null; title: string; version: number }>(`SELECT v.id::text AS id, v.created_at AS at,
            v.author_identity_id::text AS who, d.title, v.version
          FROM gov_proposal_document_versions v JOIN gov_proposal_documents d ON d.id = v.document_id
          WHERE d.delivery_project_id = :projectId AND v.author_kind <> 'system' AND v.created_at >= :since ORDER BY v.created_at LIMIT ${LIMIT}`, p),
        q<{ id: string; at: string; who: string | null }>(`SELECT id::text AS id, resolved_at AS at, resolved_by::text AS who FROM gov_proposal_document_gaps
            WHERE delivery_project_id = :projectId AND resolved_at IS NOT NULL AND resolved_at >= :since ORDER BY resolved_at LIMIT ${LIMIT}`, p),
        q<{ id: string; at: string }>(`SELECT b.id::text AS id, b.created_at AS at FROM gov_source_bundles b
            WHERE b.qualification_key IN (SELECT canonical_opportunity_id FROM gov_qualifications WHERE delivery_project_id = :projectId)
              AND b.created_at >= :since ORDER BY b.created_at LIMIT ${LIMIT}`, p),
      ]);
      const who = await names([...versions, ...gaps].map((r) => r.who).filter((x): x is string => !!x), tabs.map((t) => t.who).filter(Boolean));
      const { WORK_TABS } = await import('./govWorkTabs');
      const def = (k: string) => WORK_TABS.find((t) => t.key === k);
      return [
        ...tabs.map((t): Activity => ({ kind: 'tab_started', id: t.id, at: iso(t.at), who: first(who.get(t.who), null), tabNumber: def(t.tab)?.number, tabLabel: def(t.tab)?.label ?? t.tab })),
        ...versions.map((v): Activity => ({ kind: 'doc_version', id: v.id, at: iso(v.at), who: v.who ? first(who.get(v.who), null) : null, docTitle: String(v.title || ''), version: Number(v.version) || 1 })),
        ...gaps.map((g): Activity => ({ kind: 'gap_resolved', id: g.id, at: iso(g.at), who: g.who ? first(who.get(g.who), null) : null })),
        ...bundles.map((b): Activity => ({ kind: 'bundle', id: b.id, at: iso(b.at), who: null })),
      ].sort((a, b) => a.at.localeCompare(b.at));
    },
    async doneTabs(projectId: string): Promise<DoneTab[]> {
      const { contractSteps, openedTabs } = await import('./govWorkTabStore');
      const { computeWorkTabs } = await import('./govWorkTabs');
      const c = await within(contractSteps(projectId));
      if (!c) return [];
      const opened = await within(openedTabs(projectId));
      const done = computeWorkTabs({ projectId, title: c.title }, c.steps, opened).filter((t) => t.state === 'done');
      const who = await names([], opened.map((o) => o.openedBy.toLowerCase()));
      return done.map((t) => ({ key: t.key, number: t.number, label: t.label, who: first(who.get((opened.find((o) => o.tab === t.key)?.openedBy ?? '').toLowerCase()), null) }));
    },
    async recentPosts(ticketId: string, since: string): Promise<number> {
      const r = await q<{ n: string | number }>(`SELECT count(*) AS n FROM board_ticket_events
          WHERE ticket_id = :ticketId AND event_key LIKE 'prog:%' AND posted_at > :since`, { ticketId, since });
      return Number(r[0]?.n ?? 0);
    },
    /**
     * GP4 attempt 2: the queue's cards, ONE read for every listed contract: last activity (the same four sources as
     * progressRow), the poster's failure streak, and whether the contract is still being worked.
     */
    async progressRows(ids: readonly string[]): Promise<ProgressCardRow[]> {
      if (!ids.length) return [];
      await ensureCursorTable(q);
      const rows = await q<{ pid: string; last: string | null; failures: number | null; submitted: string | null; outcome: string | null }>(`SELECT p.id::text AS pid,
          GREATEST(
            (SELECT max(opened_at) FROM gov_work_tabs w WHERE w.delivery_project_id = p.id),
            (SELECT max(v.created_at) FROM gov_proposal_document_versions v JOIN gov_proposal_documents d ON d.id = v.document_id
              WHERE d.delivery_project_id = p.id AND v.author_kind <> 'system'),
            (SELECT max(resolved_at) FROM gov_proposal_document_gaps g WHERE g.delivery_project_id = p.id),
            (SELECT max(b.created_at) FROM gov_source_bundles b WHERE b.qualification_key IN
              (SELECT canonical_opportunity_id FROM gov_qualifications WHERE delivery_project_id = p.id))) AS last,
          c.failures, s.externally_submitted_at AS submitted, s.outcome
        FROM delivery_projects p
        LEFT JOIN gov_progress_cursor c ON c.delivery_project_id = p.id
        LEFT JOIN gov_submission s ON s.delivery_project_id = p.id
        WHERE p.id::text IN (:ids) LIMIT ${LIMIT}`, { ids: [...ids] });
      return rows.map((r) => ({ projectId: String(r.pid), lastActivityAt: r.last ? iso(r.last) : null, failures: Number(r.failures ?? 0) || 0,
        working: !r.submitted && (!r.outcome || r.outcome === 'pending') }));
    },
    /** GP4: the contract record's flag inputs. */
    async progressRow(projectId: string): Promise<ProgressRow> {
      await ensureCursorTable(q);
      const r = (await q<{ last: string | null; failures: number | null }>(`SELECT GREATEST(
            (SELECT max(opened_at) FROM gov_work_tabs WHERE delivery_project_id = :projectId),
            (SELECT max(v.created_at) FROM gov_proposal_document_versions v JOIN gov_proposal_documents d ON d.id = v.document_id
              WHERE d.delivery_project_id = :projectId AND v.author_kind <> 'system'),
            (SELECT max(resolved_at) FROM gov_proposal_document_gaps WHERE delivery_project_id = :projectId),
            (SELECT max(b.created_at) FROM gov_source_bundles b WHERE b.qualification_key IN
              (SELECT canonical_opportunity_id FROM gov_qualifications WHERE delivery_project_id = :projectId))) AS last,
          (SELECT failures FROM gov_progress_cursor WHERE delivery_project_id = :projectId) AS failures`, { projectId }))[0];
      return { lastActivityAt: r?.last ? iso(r.last) : null, failures: Number(r?.failures ?? 0) || 0 };
    },
  };
}

type IdentityOps = Pick<typeof import('../ops/basecampToken'), 'lastBcIdentityCheck' | 'refreshBcToken'>;
/**
 * GP4 attempt 2: the token's identity for the unattended poster. A verdict already on record is used as it is; with none
 * (or 'unknown') the check is run first (refreshBcToken re-reads the rotation source and verifies who the token is), then
 * read again. A failed check stays 'unknown', so the poster skips the run.
 */
export async function progressIdentity(ops?: IdentityOps): Promise<'match' | 'mismatch' | 'unknown'> {
  const t = ops ?? await import('../ops/basecampToken');
  const seen = t.lastBcIdentityCheck();
  if (seen && seen.outcome !== 'unknown') return seen.outcome;
  try { await t.refreshBcToken(); } catch { return 'unknown'; }
  return t.lastBcIdentityCheck()?.outcome ?? 'unknown';
}

/** The production deps: this store, the board_ticket_events claim, and httpGovBcClient (as Ali). */
export function defaultProgressDeps(env: NodeJS.ProcessEnv = process.env): ProgressDeps {
  const s = progressStore();
  return {
    enabled: () => String(env.GOV_PROGRESS_POSTS ?? '').trim().toLowerCase() !== 'off',
    contracts: () => s.contracts(),
    cursor: (id) => s.cursor(id),
    saveCursor: (id, c) => s.saveCursor(id, c),
    activity: (id, since) => s.activity(id, since),
    doneTabs: (id) => s.doneTabs(id),
    handledKeys: async (t) => (await import('./ticketStore')).postedKeys(t),
    recentPosts: (t, since) => s.recentPosts(t, since),
    claim: async (t, k) => (await import('./ticketStore')).claimEvent(t, k),
    release: async (t, k) => (await import('./ticketStore')).releaseEvent(t, k),
    post: async (ticket, html) => (await import('../factory/govBasecampClient')).httpGovBcClient(ticket.bucket).postComment(ticket.todoId, html),
    findMarker: async (ticket, marker) =>
      !!(await (await import('../factory/govBasecampClient')).httpGovBcClient(ticket.bucket).findCommentWithMarker(ticket.todoId, marker)),
    identity: () => progressIdentity(),
    now: () => new Date(),
    log(level, event, context, errorClass) {
      const line = JSON.stringify({ timestamp: new Date().toISOString(), level, service: 'backend', event,
        outcome: level === 'info' ? 'success' : 'failure', ...(errorClass ? { error_class: errorClass } : {}), context });
      // eslint-disable-next-line no-console
      (level === 'error' ? console.error : level === 'warn' ? console.warn : console.log)(line);
    },
  };
}
