/**
 * publishLedger - what an adapter remembers about its own earlier attempts at one job, so a retry
 * never posts the same thing twice.
 *
 * WHY. LinkedIn takes an idempotency key; X and TikTok do not, and neither offers a cheap way to
 * search the account for "the post this job already made" the way YouTube's job tag does (X
 * charges per read). The worker's own guard - `ExternalPublication` unique on (provider,
 * external_id) - only works once the id is known. The window it cannot cover is "the network
 * created the post, then the answer was lost": a timeout, a crash, a failed database write.
 *
 * HOW. Three marks, written to `platform_delivery_events` under the job (append-only, no new
 * table, visible in the job's timeline):
 *   started  - written immediately BEFORE the call that creates the post.
 *   rejected - the network answered that call with an error: nothing was created.
 *   created  - the network answered with the post's id (or TikTok's publish id).
 * The adapter reads the latest mark before doing anything:
 *   created          -> rebuild the receipt from it; post nothing.
 *   started (alone)  -> the outcome is UNKNOWN; refuse, permanently, and say "check the account".
 *   rejected / none  -> post.
 * A person clearing a refusal uses the queue's Retry button, which writes `manual_retry`; a
 * `manual_retry` newer than a lone `started` means "I checked, it is not there" and clears it.
 * It never clears `created`: a post that exists is not re-posted by a button.
 *
 * FAILURE MODES. If writing `started` fails, nothing is posted (the error propagates, transient).
 * If writing `created` fails after the post exists, the adapter still returns the receipt so the
 * worker records it; were the worker then to fail too, the lone `started` makes the retry refuse
 * rather than duplicate. Not handled: two workers running one job at once - the worker's claim is
 * what prevents that.
 */

export type LedgerMark =
  | { kind: 'started'; at: string }
  | { kind: 'rejected'; at: string }
  | { kind: 'created'; at: string; externalId: string; detail: Record<string, unknown> };

export type LedgerWrite =
  | { kind: 'started' }
  | { kind: 'rejected' }
  | { kind: 'created'; externalId: string; detail?: Record<string, unknown> };

export interface PublishLedger {
  /** The mark that decides what a new attempt may do, or null when it may post. */
  last(jobId: string): Promise<LedgerMark | null>;
  record(jobId: string, provider: string, mark: LedgerWrite): Promise<void>;
}

export const LEDGER_EVENT_TYPES = {
  started: 'ledger_post_started',
  rejected: 'ledger_post_rejected',
  created: 'ledger_post_created',
} as const;

const MANUAL_RETRY = 'manual_retry';

/** One stored event as the decision needs it. `seq` orders events; larger is newer. */
export interface LedgerEventRow {
  seq: number;
  eventType: string;
  occurredAt: Date;
  payload: Record<string, unknown>;
}

/** Pure: the newest ledger event, with a newer manual retry clearing a lone `started`. */
export function decideLastMark(rows: readonly LedgerEventRow[]): LedgerMark | null {
  const sorted = [...rows].sort((a, b) => b.seq - a.seq);
  const ledger = sorted.find((r) => (Object.values(LEDGER_EVENT_TYPES) as string[]).includes(r.eventType));
  if (!ledger) return null;
  const at = ledger.occurredAt.toISOString();
  if (ledger.eventType === LEDGER_EVENT_TYPES.created) {
    const externalId = ledger.payload.external_id;
    if (typeof externalId !== 'string' || externalId === '') return { kind: 'started', at };
    const { external_id: _drop, ...detail } = ledger.payload;
    return { kind: 'created', at, externalId, detail };
  }
  if (ledger.eventType === LEDGER_EVENT_TYPES.rejected) return { kind: 'rejected', at };
  const retriedSince = sorted.some((r) => r.eventType === MANUAL_RETRY && r.seq > ledger.seq);
  return retriedSince ? null : { kind: 'started', at };
}

function log(level: 'warn' | 'error', event: string, context: Record<string, unknown>): void {
  const line = JSON.stringify({ timestamp: new Date().toISOString(), level, service: 'publishing-ledger', event, outcome: 'failure', context });
  if (level === 'error') console.error(line); else console.warn(line);
}

/** The production ledger, on platform_delivery_events. Models load on first use, never at import. */
export function makeDbPublishLedger(): PublishLedger {
  return {
    async last(jobId) {
      const { PlatformDeliveryEvent } = await import('../../models');
      const rows = await PlatformDeliveryEvent.findAll({
        where: { publishing_job_id: jobId, event_type: [...Object.values(LEDGER_EVENT_TYPES), MANUAL_RETRY] },
        order: [['id', 'DESC']],
        limit: 50,
      });
      return decideLastMark(rows.map((r) => ({
        seq: Number(r.id),
        eventType: r.event_type,
        occurredAt: r.occurred_at,
        payload: r.payload_redacted ?? {},
      })));
    },
    async record(jobId, provider, mark) {
      const { PlatformDeliveryEvent } = await import('../../models');
      try {
        await PlatformDeliveryEvent.create({
          publishing_job_id: jobId,
          provider,
          direction: 'internal',
          event_type: LEDGER_EVENT_TYPES[mark.kind],
          // Ids only. Never a token, never a request body.
          payload_redacted: mark.kind === 'created' ? { external_id: mark.externalId, ...(mark.detail ?? {}) } : {},
          correlation_id: jobId,
          occurred_at: new Date(),
        });
      } catch (err) {
        log('error', 'ledger_write_failed', { job_id: jobId, provider, mark: mark.kind, error_class: (err as Error)?.name ?? 'Error' });
        throw err;
      }
    },
  };
}

/**
 * Record a mark whose loss must not stop the caller (`created` after the post exists, `rejected`
 * on the way to throwing the network's error). Logged; the next attempt's refusal covers the gap.
 */
export async function recordQuietly(ledger: PublishLedger, jobId: string, provider: string, mark: LedgerWrite): Promise<void> {
  try {
    await ledger.record(jobId, provider, mark);
  } catch (err) {
    log('warn', 'ledger_mark_lost', { job_id: jobId, provider, mark: mark.kind, error_class: (err as Error)?.name ?? 'Error' });
  }
}
