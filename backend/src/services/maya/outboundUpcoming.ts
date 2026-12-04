import { QueryTypes } from 'sequelize';
import { sequelize } from '../../config/database';
import { env } from '../../config/env';
import { isExplorerFeatureEnabled } from '../../config/explorerGrowthFlags';
import { maskEmail } from '../../utils/piiRedaction';
import {
  EXPLORER_DRAFT_STATUS,
  EXPLORER_DRAFT_REJECTED_STATUS,
} from '../explorerGrowth/drafts/draftContracts';
import { EXPLORER_COMPOSER_PREFIX } from '../explorerGrowth/send/explorerSendGuards';

/**
 * What is coming: everything the brain has prepared that has NOT reached the approval queue.
 *
 * ── WHY ──────────────────────────────────────────────────────────────────────────────────────
 *
 * Ali, 2026-12-04: *"Can we have an upcoming category too"*, alongside the queue waiting for him
 * and the history of what already happened.
 *
 * ── THE MEASUREMENT THAT DECIDED WHAT THIS PANEL IS ALLOWED TO CLAIM ────────────────────────
 *
 * The obvious build lists the 54 un-queued drafts under the word "upcoming" and stops. Measured
 * read-only against production on 2026-12-04, that would have been false, and the evidence is
 * blunt: of the 78 Explorer drafts that exist, **not one was written in UTC hour 7**. They were
 * written in hours 3, 11, 12, 13, 15, 16, 17 and 23. The nightly render's cron fires at 07:20
 * UTC, so the nightly render has never produced a draft in its life. It cannot have: its entry
 * point refuses unless the draft-render feature is on, and that feature is deliberately unset.
 *
 * Every draft in the database was therefore produced by somebody running a render by hand. And
 * the oldest 29 carry decision dates of 2026-08-31 and 2026-09-02 while having been WRITTEN on
 * 2026-10-31 to 11-02, which makes them hand-run backfills of decisions that were two months
 * old at the time.
 *
 * So the honest headline of this module is not "here is what is coming next". It is: **nothing
 * moves from here into the approval queue on its own.** A draft reaches the queue only inside
 * the run that creates it, and only while Explorer sending is on; a run that happens with
 * sending off leaves the draft stranded, because the renderer skips any decision that already
 * carries a draft (`draftSkipReason` returns `already_drafted` first) and a nightly run only
 * ever looks at its own date. Nothing revisits yesterday.
 *
 * That is why every row here reports its AGE and its own decision date, and why `promotion`
 * states in words what has to be true before any of it moves. A panel that implied a 34-day-old
 * backfill of an August decision was about to be sent would be the most misleading screen in
 * the console.
 *
 * ── IT CANNOT PROMOTE, QUEUE, SEND OR DECIDE ANYTHING ───────────────────────────────────────
 *
 * Reads only. There is no write, no enqueue and no status change in this file, and none may be
 * added: the whole point of the approval queue is that a message arrives there by a path with a
 * gate on it. `outboundUpcoming.test.ts` reads this file to assert that, the same way
 * `outboundHistory.test.ts` does for the history module.
 *
 * No body is returned either. A list carrying 54 full message bodies is the shape a bulk screen
 * starts as; the subject, the person and the reason are what a reviewer needs to see here.
 */

/** Where a prepared message has got to, when it is not in the approval queue. */
export type UpcomingStage =
  /** Drafted, the copy gate passed it, and it is not in the queue. */
  | 'ready_to_queue'
  /** Drafted, and the copy gate refused the copy. The reasons are on the row. */
  | 'copy_refused';

export interface UpcomingRow {
  /** The `scheduled_emails` row id. Not an approval id: this row is not in the queue. */
  id: string;
  stage: UpcomingStage;
  subject: string;
  /** `a***@domain`, masked here so the raw column never reaches a route. */
  recipient_masked: string;
  /** When the draft was written. */
  drafted_at: string;
  /**
   * Whole days since it was written. Load-bearing rather than decorative: 29 of these are over
   * a month old, and age is the only thing on the row that says "this is not imminent".
   */
  age_days: number;
  /**
   * The date the Governor made the decision this draft answers. When it is far earlier than
   * `drafted_at`, the draft is a backfill of an old decision rather than anything recent.
   */
  decision_date: string | null;
  decision_id: string | null;
  /** The copy gate's own sentences. Empty unless `stage` is `copy_refused`. */
  refusal_reasons: string[];
  /**
   * Whether the brain's snapshot was stored with the draft. Reported because it is absent on
   * roughly half of them, and without it there is no record of what the brain was looking at.
   */
  brain_snapshot_present: boolean;
}

export interface UpcomingNotDrafted {
  /** Decisions in the window that never produced a message at all. */
  count: number;
  /** Days covered by `count`. */
  window_days: number;
  /** Per-day counts, newest first, so a day the render did run is visible as a dip. */
  by_date: Array<{ decision_date: string; decided: number; drafted: number }>;
}

export interface UpcomingPromotion {
  /** Does anything move these into the approval queue without a person running it? */
  automatic: boolean;
  /** Said in words, because `false` alone invites the reader to assume a schedule exists. */
  explanation: string;
}

export interface OutboundUpcoming {
  ready_to_queue: UpcomingRow[];
  copy_refused: UpcomingRow[];
  not_drafted: UpcomingNotDrafted;
  promotion: UpcomingPromotion;
  totals: {
    ready_to_queue: number;
    copy_refused: number;
    /** The oldest row's age, across both lists. Null when there are no rows. */
    oldest_age_days: number | null;
  };
}

interface RawUpcoming {
  id: string;
  subject: string | null;
  to_email: string | null;
  status: string;
  created_at: Date | string;
  decision_id: string | null;
  decision_date: string | null;
  gate_issues: unknown;
  brain_snapshot_present: boolean;
}

function wholeDaysSince(at: Date | string, now: Date): number {
  const then = at instanceof Date ? at : new Date(at);
  const ms = now.getTime() - then.getTime();
  // Clamped at zero for the same reason the send gap is: a row written "in the future" by a
  // skewed clock or a bad backfill must not read as a negative age, which would sort as newest.
  return Math.max(0, Math.floor(ms / 86400000));
}

/**
 * The gate's reasons, defensively.
 *
 * `metadata.quality_gate.issues` is an untyped jsonb blob written by a different module, so it
 * is read as "whatever is there, keep the strings" rather than trusted to be an array of
 * strings. A malformed blob yields no reasons, which the screen states as "no reason recorded" -
 * never as "it passed".
 */
export function gateRefusalReasons(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((r) => (typeof r === 'string' ? r.trim() : ''))
    .filter((r) => r.length > 0);
}

export interface UpcomingDeps {
  query: (sql: string, replacements: Record<string, unknown>) => Promise<unknown[]>;
  now: () => Date;
  draftRenderOn: () => boolean;
}

export function defaultUpcomingDeps(): UpcomingDeps {
  return {
    query: (sql, replacements) =>
      sequelize.query(sql, { replacements, type: QueryTypes.SELECT }) as Promise<unknown[]>,
    now: () => new Date(),
    // Read through the helper, never by naming a sub-flag property: the dark-launch guard is a
    // raw text scan that reads comments too, and it is right to be.
    draftRenderOn: () => isExplorerFeatureEnabled('draftRender', env.explorerGrowth),
  };
}

/**
 * The drafts that exist and are not in the approval queue.
 *
 * `NOT EXISTS` rather than a `LEFT JOIN ... IS NULL`: the join key is a composed string, not a
 * declared foreign key with a unique index behind it, so two approvals sharing one `composed_by`
 * would multiply a draft into two identical rows and inflate the count on the screen. `NOT
 * EXISTS` cannot do that whatever the data looks like.
 *
 * `explorer_draft_superseded` is excluded by listing the two statuses positively instead of
 * excluding the one. A superseded draft is a stale copy that a regeneration replaced, and it is
 * neither upcoming nor refused; naming what belongs is also safe against a fourth draft status
 * arriving later, which would silently appear here under an exclusion list.
 */
const UPCOMING_SQL = `
  SELECT se.id::text                                       AS id,
         se.subject                                        AS subject,
         se.to_email                                       AS to_email,
         se.status                                         AS status,
         se.created_at                                     AS created_at,
         se.metadata->>'explorer_decision_id'              AS decision_id,
         se.metadata->>'explorer_decision_date'            AS decision_date,
         se.metadata->'quality_gate'->'issues'             AS gate_issues,
         (se.metadata->'brain_snapshot') IS NOT NULL       AS brain_snapshot_present
    FROM scheduled_emails se
   WHERE se.status IN (:draftStatus, :rejectedStatus)
     AND NOT EXISTS (
           SELECT 1
             FROM maya_outbound_approvals a
            WHERE a.composed_by = :prefix || (se.metadata->>'explorer_decision_id')
         )
   ORDER BY se.created_at DESC
   LIMIT :limit`;

/** Decisions with no message, per day, newest first. */
const NOT_DRAFTED_SQL = `
  SELECT d.decision_date::text                                            AS decision_date,
         count(1)::int                                                    AS decided,
         count(d.scheduled_email_id)::int                                 AS drafted
    FROM explorer_journey_decisions d
   WHERE d.decision_date >= (CURRENT_DATE - CAST(:windowDays AS integer))
   GROUP BY d.decision_date
   ORDER BY d.decision_date DESC`;

function toRow(raw: RawUpcoming, now: Date): UpcomingRow {
  const refused = raw.status === EXPLORER_DRAFT_REJECTED_STATUS;
  return {
    id: raw.id,
    stage: refused ? 'copy_refused' : 'ready_to_queue',
    subject: String(raw.subject || '').trim() || '(no subject recorded)',
    recipient_masked: maskEmail(String(raw.to_email || '')) || '(no address recorded)',
    drafted_at: (raw.created_at instanceof Date ? raw.created_at : new Date(raw.created_at)).toISOString(),
    age_days: wholeDaysSince(raw.created_at, now),
    decision_date: raw.decision_date || null,
    decision_id: raw.decision_id || null,
    // Only reported for a refused draft. A passing draft can also carry an `issues` array (the
    // gate records what it auto-fixed), and printing those beside a refusal would make a fixed
    // nit look like the reason something is stuck.
    refusal_reasons: refused ? gateRefusalReasons(raw.gate_issues) : [],
    brain_snapshot_present: raw.brain_snapshot_present === true,
  };
}

export interface UpcomingQuery {
  /** Rows per stage list. The two lists are split after the fetch, so this bounds the fetch. */
  limit?: number;
  /** Days of decision history for the not-drafted count. */
  windowDays?: number;
}

export async function listOutboundUpcoming(
  q: UpcomingQuery = {},
  deps: UpcomingDeps = defaultUpcomingDeps(),
): Promise<OutboundUpcoming> {
  const limit = Math.min(Math.max(q.limit ?? 100, 1), 200);
  const windowDays = Math.min(Math.max(q.windowDays ?? 7, 1), 60);
  const now = deps.now();

  const [rawRows, rawDays] = await Promise.all([
    deps.query(UPCOMING_SQL, {
      draftStatus: EXPLORER_DRAFT_STATUS,
      rejectedStatus: EXPLORER_DRAFT_REJECTED_STATUS,
      prefix: EXPLORER_COMPOSER_PREFIX,
      limit,
    }) as Promise<RawUpcoming[]>,
    deps.query(NOT_DRAFTED_SQL, { windowDays }) as Promise<
      Array<{ decision_date: string; decided: number; drafted: number }>
    >,
  ]);

  const rows = rawRows.map((r) => toRow(r, now));
  const readyToQueue = rows.filter((r) => r.stage === 'ready_to_queue');
  const copyRefused = rows.filter((r) => r.stage === 'copy_refused');

  const byDate = rawDays.map((d) => ({
    decision_date: String(d.decision_date),
    decided: Number(d.decided) || 0,
    drafted: Number(d.drafted) || 0,
  }));

  const automatic = deps.draftRenderOn();
  return {
    ready_to_queue: readyToQueue,
    copy_refused: copyRefused,
    not_drafted: {
      count: byDate.reduce((sum, d) => sum + Math.max(0, d.decided - d.drafted), 0),
      window_days: windowDays,
      by_date: byDate,
    },
    promotion: {
      automatic,
      explanation: automatic
        ? 'The nightly draft render is on. It writes tomorrow\'s drafts and, while Explorer sending is on, puts each passing one straight into the approval queue. It does not revisit the drafts below: a run only looks at its own day.'
        : 'Nothing below moves into your approval queue on its own. The nightly draft render is off, and no draft in the database was ever written in the hour its cron fires, so every one of these was produced by a render somebody ran by hand. A draft reaches the queue only inside the run that creates it, and a later run never looks back at an earlier day.',
    },
    totals: {
      ready_to_queue: readyToQueue.length,
      copy_refused: copyRefused.length,
      oldest_age_days: rows.length ? Math.max(...rows.map((r) => r.age_days)) : null,
    },
  };
}

