import { QueryTypes } from 'sequelize';
import { sequelize } from '../../config/database';
import { EvidenceLinkRejected, linkEvidence } from './evidenceLinkService';
import { finishRun, startRun, type IngestionTrigger } from './revenueIngestionService';
import {
  declarationProblem,
  effectiveCounterpartyMap,
  WORK_PROVIDER,
  type CounterpartyEntry,
  type IngestibleThread,
} from './emailCounterpartyMap';
import { buildEmailIngestionPlan, type EmailIngestionPlan } from './emailThreadIngestionPlan';
// One way to read a declaration, in the module that owns the table. A second copy here would
// be a second thing to keep in step with the schema.
import { listDeclarations } from './emailCounterpartyStore';

/**
 * R8 — the run. Reads the email mirror, links the threads a human has declared, and records
 * everything it refused.
 *
 * FAILURE PATHS DECIDED UP FRONT, as R5's runner does, because an ingester that half-works
 * silently is worse than one that does not run:
 *
 *   1. The mirror cannot be read            -> status `failed`, zero links, and the run row
 *                                               says so, which is what stops every empty
 *                                               timeline downstream claiming a measured zero.
 *   2. One link is rejected by the spine    -> counted, the reason kept, the rest continue.
 *                                               One bad declaration must not cost the others.
 *   3. A human had unlinked a thread        -> `blockedByUnlink`, which is a CORRECT refusal.
 *                                               R3's second rule is that automation never
 *                                               overturns a human, and a cron that undid a
 *                                               correction would teach people to stop
 *                                               correcting.
 *   4. More links than the cap              -> `truncated`, with the remainder reported as
 *                                               `cap_reached` rather than dropped quietly.
 *   5. The declaration table is missing     -> falls back to the seed map and reports it. The
 *                                               run links less rather than linking wrongly.
 *
 * This function NEVER THROWS. A caller is a cron or a button, and neither can do anything
 * useful with an exception.
 */

export const SOURCE_SYSTEM = 'email_thread';

/**
 * A cap, because the mirror holds 115,572 messages and a declaration mistake on a busy domain
 * should cost one bounded run rather than an unbounded one. Lower than R5's 2,000: a thread is
 * a heavier claim than a todo, and the measured universe of real correspondence is ~900.
 */
export const MAX_LINKS_PER_RUN = Number(process.env.R8_MAX_LINKS_PER_RUN || 500);

/**
 * How far back to read. The mirror reaches to 2019 and the Revenue Room is about live revenue,
 * so an unbounded first run would link a decade of correspondence to today's bets. Bounded by
 * default and overridable, rather than silently total.
 */
export const LOOKBACK_DAYS = Number(process.env.R8_LOOKBACK_DAYS || 540);

interface ThreadRow {
  thread_key: string;
  subject: string | null;
  participants: string[] | null;
  providers: string[] | null;
  message_count: number | string;
  first_received_at: Date | string;
  last_received_at: Date | string;
}

/**
 * Group the mirror into threads.
 *
 * Grouped in SQL rather than in Node because the alternative is pulling 115,572 rows across
 * the wire to count them. `to_addresses` and `cc_addresses` are JSONB arrays whose elements
 * are sometimes `{address}` objects and sometimes bare strings — two different writers over
 * the table's life, normalised in `enterpriseIntakeSync.ts` for the same reason — so both
 * shapes are handled here rather than trusted.
 *
 * Only the work mailbox is read. Ali's hotmail and personal Gmail are excluded in the WHERE
 * clause, not filtered afterwards: 6,314 personal messages share this table, and a policy
 * applied after the read is a policy that one future refactor can drop.
 */
export async function readIngestibleThreads(lookbackDays = LOOKBACK_DAYS): Promise<IngestibleThread[]> {
  const rows = await sequelize.query<ThreadRow>(
    `WITH scoped AS (
       SELECT e.provider_thread_id,
              e.provider_message_id,
              e.provider::text AS provider,
              e.subject,
              e.from_address,
              e.received_at,
              /* Both JSONB shapes: [{address}] and ["a@b"]. */
              COALESCE(
                (SELECT array_agg(lower(COALESCE(x->>'address', x#>>'{}')))
                   FROM jsonb_array_elements(
                          CASE WHEN jsonb_typeof(e.to_addresses) = 'array'
                               THEN e.to_addresses ELSE '[]'::jsonb END) AS x
                  WHERE COALESCE(x->>'address', x#>>'{}') LIKE '%@%'),
                ARRAY[]::text[]
              ) AS to_list,
              COALESCE(
                (SELECT array_agg(lower(COALESCE(x->>'address', x#>>'{}')))
                   FROM jsonb_array_elements(
                          CASE WHEN jsonb_typeof(e.cc_addresses) = 'array'
                               THEN e.cc_addresses ELSE '[]'::jsonb END) AS x
                  WHERE COALESCE(x->>'address', x#>>'{}') LIKE '%@%'),
                ARRAY[]::text[]
              ) AS cc_list
         FROM inbox_emails e
        WHERE e.provider::text = :workProvider
          AND e.received_at >= NOW() - (:lookbackDays || ' days')::interval
     )
     SELECT COALESCE(NULLIF(btrim(s.provider_thread_id), ''), s.provider_message_id) AS thread_key,
            (array_agg(s.subject ORDER BY s.received_at ASC))[1] AS subject,
            array_agg(DISTINCT p) FILTER (WHERE p IS NOT NULL AND p LIKE '%@%') AS participants,
            array_agg(DISTINCT s.provider) AS providers,
            count(*) AS message_count,
            min(s.received_at) AS first_received_at,
            max(s.received_at) AS last_received_at
       FROM scoped s
       LEFT JOIN LATERAL unnest(
              ARRAY[lower(s.from_address)] || s.to_list || s.cc_list
            ) AS p ON TRUE
      GROUP BY COALESCE(NULLIF(btrim(s.provider_thread_id), ''), s.provider_message_id)`,
    {
      type: QueryTypes.SELECT,
      replacements: { workProvider: WORK_PROVIDER, lookbackDays },
    },
  );

  return rows.map((r) => ({
    threadKey: r.thread_key,
    subject: r.subject ?? '',
    participants: r.participants ?? [],
    providers: r.providers ?? [],
    messageCount: Number(r.message_count),
    firstReceivedAt: new Date(r.first_received_at),
    lastReceivedAt: new Date(r.last_received_at),
  }));
}

export interface EmailIngestionRunResult {
  runId: string | null;
  correlationId: string;
  status: 'success' | 'partial' | 'failed';
  considered: number;
  matched: number;
  createdLinks: number;
  alreadyLinked: number;
  blockedByUnlink: number;
  rejected: number;
  truncated: boolean;
  /** True when declarations could not be read and only the seed was used. */
  seedOnly: boolean;
  skipped: Record<string, number>;
  undeclared: EmailIngestionPlan['undeclared'];
  errorClass: string | null;
  errorSummary: string | null;
}

export function statusFor(
  { rejected, truncated, failed }: { rejected: number; truncated: boolean; failed: boolean },
): 'success' | 'partial' | 'failed' {
  if (failed) return 'failed';
  // Truncation is `partial` because the run did less than it was asked to. A run that reports
  // success while leaving work undone is the thing that makes a dashboard untrustworthy.
  if (rejected > 0 || truncated) return 'partial';
  return 'success';
}

export async function runEmailThreadIngestion(
  trigger: IngestionTrigger = 'manual',
): Promise<EmailIngestionRunResult> {
  const correlationId = (global as unknown as { crypto?: Crypto }).crypto?.randomUUID?.()
    ?? require('crypto').randomUUID();
  const runId = await startRun(SOURCE_SYSTEM, trigger, correlationId);
  const t0 = Date.now();

  const base = {
    runId,
    correlationId,
    considered: 0,
    matched: 0,
    createdLinks: 0,
    alreadyLinked: 0,
    blockedByUnlink: 0,
    rejected: 0,
    truncated: false,
    seedOnly: false,
    skipped: {} as Record<string, number>,
    undeclared: [] as EmailIngestionPlan['undeclared'],
    errorClass: null as string | null,
    errorSummary: null as string | null,
  };

  let plan: EmailIngestionPlan;
  let seedOnly = false;
  try {
    const [threads, declared] = await Promise.all([readIngestibleThreads(), listDeclarations()]);
    seedOnly = declared === null;
    // A declaration that would never match, or that names a blocked sender, is dropped here
    // rather than carried into the plan: the run should not spend a link attempt on it.
    const usable = (declared ?? []).filter((d) => declarationProblem(d.kind, d.id) === null);
    plan = buildEmailIngestionPlan(threads, effectiveCounterpartyMap(usable));
  } catch (err: unknown) {
    const e = err as { error_class?: string; name?: string; message?: string };
    const errorClass = e?.error_class || e?.name || 'Error';
    const result: EmailIngestionRunResult = {
      ...base,
      status: 'failed',
      errorClass,
      errorSummary: String(e?.message || err).slice(0, 500),
    };
    console.error(JSON.stringify({
      timestamp: new Date().toISOString(),
      level: 'error',
      service: 'revenue-ingestion',
      event: 'email_thread_ingestion_failed',
      correlation_id: correlationId,
      duration_ms: Date.now() - t0,
      outcome: 'failure',
      error_class: errorClass,
      context: { source_system: SOURCE_SYSTEM, trigger },
    }));
    await finishRun(runId, { ...result, skipped: {}, unmatchedContainers: [] });
    return result;
  }

  const attempt = plan.links.slice(0, MAX_LINKS_PER_RUN);
  const truncated = plan.links.length > attempt.length;

  let createdLinks = 0;
  let alreadyLinked = 0;
  let blockedByUnlink = 0;
  let rejected = 0;
  const rejectionReasons = new Set<string>();

  for (const link of attempt) {
    try {
      const res = await linkEvidence(link);
      if (res.created) createdLinks += 1;
      else if (res.blockedByUnlink) blockedByUnlink += 1;
      else alreadyLinked += 1;
    } catch (err: unknown) {
      rejected += 1;
      if (rejectionReasons.size < 5) {
        const e = err as { name?: string; message?: string };
        rejectionReasons.add(err instanceof EvidenceLinkRejected
          ? err.message
          : `${e?.name || 'Error'}: ${e?.message || err}`);
      }
    }
  }

  const skipped: Record<string, number> = { ...plan.skipped };
  if (truncated) skipped.cap_reached = plan.links.length - attempt.length;

  const result: EmailIngestionRunResult = {
    ...base,
    status: statusFor({ rejected, truncated, failed: false }),
    considered: plan.coverage.considered,
    matched: plan.coverage.matched,
    createdLinks,
    alreadyLinked,
    blockedByUnlink,
    rejected,
    truncated,
    seedOnly,
    skipped,
    undeclared: plan.undeclared,
    errorClass: rejected > 0 ? 'ValidationError' : null,
    errorSummary: rejected > 0 ? [...rejectionReasons].join(' | ').slice(0, 500) : null,
  };

  console.log(JSON.stringify({
    timestamp: new Date().toISOString(),
    level: 'info',
    service: 'revenue-ingestion',
    event: 'email_thread_ingestion_completed',
    correlation_id: correlationId,
    duration_ms: Date.now() - t0,
    outcome: result.status === 'success' ? 'success' : 'partial',
    context: {
      source_system: SOURCE_SYSTEM,
      trigger,
      considered: result.considered,
      matched: result.matched,
      created: result.createdLinks,
      seed_only: seedOnly,
    },
  }));

  // `unmatchedContainers` is the run table's generic column for "what was not claimed"; R8's
  // undeclared counterparties are that, for email.
  await finishRun(runId, { ...result, unmatchedContainers: plan.undeclared });
  return result;
}
