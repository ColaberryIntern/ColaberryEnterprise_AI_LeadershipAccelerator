/**
 * AB3.3: post-call webhooks. After a call on an agent ends, a signed summary goes to each of that agent's active
 * hooks (owner allowlist only, safeEgress.ts). Run from the existing 5-minute voice sweep, so a summary leaves
 * within about five minutes of the call ending.
 *
 * Exactly once, honestly stated:
 *   - ENQUEUE is exactly once: one voice_webhook_deliveries row per (hook, call), by a unique index.
 *   - SEND: a due delivery is claimed with a lease (next_attempt_at pushed ahead), sent OUTSIDE any
 *     transaction, then marked delivered. If the process dies, or the mark fails, after the receiver got it but before the mark
 *     re-sends after the lease, so every request carries delivery_id for the receiver to drop a repeat. That
 *     is as close to exactly once as a network allows; the docs and the payload say so.
 *   - FAILURE: retried after 1 min, 5 min, 30 min, 2 h; after the 5th failed attempt the delivery is 'dead'
 *     (the dead letter) with its error class, visible to the admin, who can requeue it.
 * The payload holds no phone number. The transcript is included only when the hook asks for it, redacted.
 */
export const BACKOFF_MINUTES = [1, 5, 30, 120] as const;
export const MAX_ATTEMPTS = BACKOFF_MINUTES.length + 1;
export const LEASE_MINUTES = 10;

/** After a failed attempt (attempts = attempts so far, including this one): retry when, or dead. Pure. */
export function afterFailure(attempts: number, now: Date): { status: 'pending'; nextAttemptAt: Date } | { status: 'dead' } {
  if (attempts >= MAX_ATTEMPTS) return { status: 'dead' };
  return { status: 'pending', nextAttemptAt: new Date(now.getTime() + BACKOFF_MINUTES[attempts - 1] * 60_000) };
}

export interface DueDelivery {
  id: string; attempts: number; hook_id: string; endpoint_url: string; signing_secret: string; include_transcript: boolean;
  call: { id: string; agent_key: string; version: number | null; direction: string; state: string; test_mode: boolean; duration_seconds: number | null; created_at: string; ended_at: string | null };
  transcript: string | null;
}

export interface DeliveryDeps {
  enqueue: () => Promise<number>;
  claimDue: (limit: number) => Promise<DueDelivery[]>;
  markDelivered: (id: string) => Promise<void>;
  markFailed: (id: string, attempts: number, outcome: ReturnType<typeof afterFailure>, errorClass: string) => Promise<void>;
  send: (url: string, payload: unknown, secret: string) => Promise<unknown>;
  redact: (text: string) => string;
  now: () => Date;
  log: (line: Record<string, unknown>) => void;
}

/** The signed summary. Pure. */
export function summaryPayload(d: DueDelivery, redact: (t: string) => string): Record<string, unknown> {
  return {
    event: 'call.ended', delivery_id: d.id, note: 'Deliveries may repeat after a failure; drop a delivery_id you have already processed.',
    call: { id: d.call.id, agent_key: d.call.agent_key, version: d.call.version, direction: d.call.direction, state: d.call.state, test: d.call.test_mode,
      duration_seconds: d.call.duration_seconds, started_at: d.call.created_at, ended_at: d.call.ended_at },
    ...(d.include_transcript && d.transcript ? { transcript: redact(d.transcript) } : {}),
  };
}

export async function runPostCallHooks(d: DeliveryDeps, limit = 20): Promise<{ enqueued: number; delivered: number; failed: number; dead: number }> {
  const enqueued = await d.enqueue();
  const due = await d.claimDue(limit);
  let delivered = 0; let failed = 0; let dead = 0;
  for (const x of due) {
    let sent = false;
    try {
      await d.send(x.endpoint_url, summaryPayload(x, d.redact), x.signing_secret); // eslint-disable-line no-await-in-loop
      sent = true;
      await d.markDelivered(x.id); // eslint-disable-line no-await-in-loop
      delivered += 1;
    } catch (e) {
      if (sent) {
        // The receiver HAS it; only our record failed. Not a send failure: no retry is scheduled and no attempt is
        // counted. The lease still holds the row, so it is re-sent only after the lease (10 min) if the mark never
        // lands, and that repeat carries the same delivery_id for the receiver to drop.
        delivered += 1;
        d.log({ level: 'error', service: 'voice-studio', event: 'voice_webhook_mark_failed', outcome: 'partial', error_class: (e as Error).name || 'DatabaseError', delivery_id: x.id, call_id: x.call.id });
        continue;
      }
      const errorClass = (e as { errorClass?: string; name?: string })?.errorClass ?? (e as Error).name ?? 'UpstreamUnavailable';
      const attempts = x.attempts + 1;
      const outcome = afterFailure(attempts, d.now());
      await d.markFailed(x.id, attempts, outcome, errorClass); // eslint-disable-line no-await-in-loop
      if (outcome.status === 'dead') dead += 1; else failed += 1;
      d.log({ level: outcome.status === 'dead' ? 'error' : 'warn', service: 'voice-studio', event: outcome.status === 'dead' ? 'voice_webhook_dead_letter' : 'voice_webhook_retry',
        outcome: 'failure', error_class: errorClass, delivery_id: x.id, call_id: x.call.id, attempts });
    }
  }
  return { enqueued, delivered, failed, dead };
}
