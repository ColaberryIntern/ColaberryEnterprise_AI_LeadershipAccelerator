import type { OutboundConfidence } from './outboundConfidence';

/**
 * Record what the score said at the moment a message entered the approval queue.
 *
 * ## WHAT THIS IS FOR
 *
 * `outboundAutomationControls.ts` reports the `auto_approve_confidence` slider as `not_built`,
 * blocked until "shadow mode, which records what the automation WOULD have decided beside what
 * you actually decided". This is the writing half of that record. `outboundShadowReview.ts` is
 * the reading half. Between them they produce the only evidence that could justify a threshold,
 * and neither of them can act on one.
 *
 * ## IT CANNOT APPROVE, HOLD, REORDER OR SEND ANYTHING
 *
 * This module writes one row to one table that has no status column, no decider column and no
 * message. It is called after the queue row already exists and it returns a value the caller
 * ignores. The human approval invariant is untouched: every message still waits for a named
 * person's click, and nothing here reads a threshold, because there is nothing yet to read one
 * against. That is the point of the sequence - evidence first, then a slider, and only if the
 * evidence earns it.
 *
 * ## FAIL-SOFT, DELIBERATELY AND IN ONE DIRECTION
 *
 * Every failure here is swallowed into a warn and reported as `recorded: false`. The asymmetry is
 * the reasoning: a missing shadow row costs one data point in an analysis, while a shadow row
 * that could throw would mean a message Maya composed never reaches the queue at all, which
 * presents to Ali as a Maya who silently stopped working. An evidence log is never allowed to be
 * load-bearing for the thing it observes.
 *
 * The timeout is part of that. Swallowing exceptions does not protect the caller from a query
 * that hangs, and `enqueueOutbound` is on the composing path, so the whole capture is raced
 * against `CAPTURE_TIMEOUT_MS` and abandoned if it is slow.
 *
 * ## IDEMPOTENT
 *
 * `uq_moss_approval_id` means one reading per queued message. A replayed compose dedupes on the
 * approvals table and the duplicate insert here is caught and reported as `already_recorded`,
 * not as a failure, so re-running a drafting job cannot weight one message twice in a sweep.
 */

/** How long the capture may take before it is abandoned. It is on the composing path. */
export const CAPTURE_TIMEOUT_MS = 5000;

export interface ShadowCaptureInput {
  /** The queue row this reading is about. It must already exist: the table has a foreign key. */
  approvalId: string;
  capability: string;
  /** `explorer_growth:<decisionId>` when there is a Governor decision behind the message. */
  composedBy: string;
  correlationId: string;
}

export type ShadowCaptureOutcome =
  | 'recorded'
  | 'already_recorded'
  | 'no_score_available'
  | 'timed_out'
  | 'failed';

export interface ShadowCaptureResult {
  recorded: boolean;
  outcome: ShadowCaptureOutcome;
  /** The reading that was stored, when one was. */
  percent?: number | null;
}

export interface ShadowRecordDeps {
  /**
   * The score, as it stands right now, for this row. Injected so a test can assert the fail-soft
   * contract without a database, and so this module holds no opinion about how a score is made.
   */
  score: (input: ShadowCaptureInput) => Promise<{
    confidence: OutboundConfidence;
    decisionId: string | null;
  } | null>;
  persist: (row: {
    approval_id: string;
    captured_at: Date;
    capability: string;
    composed_by: string;
    correlation_id: string;
    decision_id: string | null;
    percent: number | null;
    coverage: number;
    inputs: OutboundConfidence['inputs'];
    caveats: string[];
  }) => Promise<void>;
  now: () => Date;
  timeoutMs: number;
}

function log(event: string, outcome: 'success' | 'failure', context: Record<string, unknown>): void {
  console.log(JSON.stringify({
    timestamp: new Date().toISOString(),
    level: outcome === 'failure' ? 'warn' : 'info',
    service: 'maya',
    event,
    outcome,
    ...context,
  }));
}

/**
 * Compose the score the way the review screen does, from the same two functions, so the stored
 * reading and the displayed reading cannot be built from different code.
 *
 * Lazily imported for the reason every import on this path is: `enqueueOutbound` is reached from
 * the agent tool surface and must not pull the Explorer Growth tree into its module graph.
 */
async function defaultScore(input: ShadowCaptureInput): Promise<{
  confidence: OutboundConfidence;
  decisionId: string | null;
} | null> {
  const { composeConfidence } = await import('./outboundConfidence');
  const { decisionIdFromComposedBy, loadExplorerDecisionContext } =
    await import('../explorerGrowth/drafts/explorerDecisionContext');

  const decisionId = decisionIdFromComposedBy(input.composedBy);
  // A missing decision is a normal state, not an error: anything composed outside Explorer
  // Growth has none, and `composeConfidence` scores it from the inputs that do exist with a
  // coverage figure saying how much of the picture was available. So this is settled rather than
  // allowed to fail the whole capture.
  const decision = decisionId
    ? await loadExplorerDecisionContext(input.composedBy).catch(() => null)
    : null;

  const confidence = await composeConfidence({ capability: input.capability }, decision);
  return { confidence, decisionId };
}

/**
 * The write, with the model imported HERE rather than at the top of the file.
 *
 * Not a style choice. `enqueueOutbound` imports this module lazily, and a top-level model import
 * runs `Model.init` the moment that import resolves, which reaches into the shared sequelize
 * instance. Forty tests in `mayaOutboundQueue.test.ts` failed on exactly that: they stub the
 * database module, so `init` found no `define` and the import threw - inside the enqueue's try
 * block, which reads any exception as the idempotency-key collision. An evidence log managed to
 * break the queue it observes by being imported. Now nothing is constructed until a row is
 * actually written.
 */
async function defaultPersist(row: Parameters<ShadowRecordDeps['persist']>[0]): Promise<void> {
  const { default: MayaOutboundShadowScore } = await import('../../models/MayaOutboundShadowScore');
  await MayaOutboundShadowScore.create(row);
}

function defaultDeps(): ShadowRecordDeps {
  return {
    score: defaultScore,
    persist: defaultPersist,
    now: () => new Date(),
    timeoutMs: CAPTURE_TIMEOUT_MS,
  };
}

/** A duplicate on `uq_moss_approval_id` is "already recorded", which is success, not failure. */
function isDuplicate(err: unknown): boolean {
  const name = err instanceof Error ? err.name : '';
  const message = err instanceof Error ? err.message : String(err);
  return name === 'SequelizeUniqueConstraintError'
    || /unique constraint|uq_moss_approval_id|duplicate key/i.test(message);
}

async function capture(
  input: ShadowCaptureInput, deps: ShadowRecordDeps,
): Promise<ShadowCaptureResult> {
  const scored = await deps.score(input);
  if (!scored) {
    log('maya_outbound_shadow_no_score', 'failure', {
      correlation_id: input.correlationId,
      context: { approval_id: input.approvalId, capability: input.capability },
    });
    return { recorded: false, outcome: 'no_score_available' };
  }

  const { confidence, decisionId } = scored;
  await deps.persist({
    approval_id: input.approvalId,
    captured_at: deps.now(),
    capability: input.capability,
    composed_by: input.composedBy,
    correlation_id: input.correlationId,
    decision_id: decisionId,
    percent: confidence.percent,
    coverage: confidence.coverage,
    inputs: confidence.inputs,
    caveats: confidence.caveats,
  });

  log('maya_outbound_shadow_recorded', 'success', {
    correlation_id: input.correlationId,
    context: {
      approval_id: input.approvalId,
      capability: input.capability,
      percent: confidence.percent,
      coverage: confidence.coverage,
      had_decision: decisionId !== null,
    },
  });
  return { recorded: true, outcome: 'recorded', percent: confidence.percent };
}

/**
 * Take and store the reading. NEVER REJECTS, and never takes longer than `timeoutMs`.
 *
 * Both halves of that contract are asserted by `__tests__/outboundShadowRecord.test.ts`, because
 * the caller is `enqueueOutbound` and a broken promise here would stop a composed message from
 * ever reaching the queue.
 */
export async function recordQueuedScore(
  input: ShadowCaptureInput, deps: ShadowRecordDeps = defaultDeps(),
): Promise<ShadowCaptureResult> {
  let timer: NodeJS.Timeout | undefined;
  try {
    const timedOut = new Promise<ShadowCaptureResult>((resolve) => {
      timer = setTimeout(
        () => resolve({ recorded: false, outcome: 'timed_out' }),
        Math.max(1, deps.timeoutMs),
      );
      // The capture is bookkeeping, so its timer must never be the reason a process stays alive.
      if (typeof timer.unref === 'function') timer.unref();
    });
    const result = await Promise.race([capture(input, deps), timedOut]);
    if (result.outcome === 'timed_out') {
      log('maya_outbound_shadow_timed_out', 'failure', {
        correlation_id: input.correlationId,
        error_class: 'TimeoutError',
        context: { approval_id: input.approvalId, timeout_ms: deps.timeoutMs },
      });
    }
    return result;
  } catch (err: unknown) {
    if (isDuplicate(err)) {
      log('maya_outbound_shadow_already_recorded', 'success', {
        correlation_id: input.correlationId,
        context: { approval_id: input.approvalId },
      });
      return { recorded: false, outcome: 'already_recorded' };
    }
    log('maya_outbound_shadow_capture_failed', 'failure', {
      correlation_id: input.correlationId,
      error_class: err instanceof Error ? err.constructor.name : 'UnknownError',
      context: {
        approval_id: input.approvalId,
        message: err instanceof Error ? err.message : String(err),
      },
    });
    return { recorded: false, outcome: 'failed' };
  } finally {
    if (timer) clearTimeout(timer);
  }
}
