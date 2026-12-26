import crypto from 'crypto';
import { UniqueConstraintError } from 'sequelize';
import { sequelize } from '../../config/database';
import MayaOutboundApproval, { type MayaOutboundStatus } from '../../models/MayaOutboundApproval';
import { resolveRecordedHumans } from '../agentDomain/recordedHumans';
import { classifyError } from '../../utils/errorClassifier';
import { deliverOutboundRow, type OutboundDelivery } from './mayaOutboundDelivery';
import { evaluatePacing, type PacingRefusal, type PacingVerdict, type StricterPacing } from './outboundPacing';

/**
 * The queue where every message Maya composes for a real person waits for Ali's decision.
 *
 * -- THE INVARIANT THIS SERVES --
 *
 *   No message Maya composes for a real person is delivered without Ali deciding that exact
 *   message. Not by a retry, a replay, a cron, a timeout, a second tool call, or a bulk button.
 *
 *   ONE STATED EXCEPTION (Ali, 2026-12-21): `autoApproveExplorerOutbound`, for Explorer Growth email
 *   only, while his `maya_explorer_auto_approve` setting is on. It is HIS standing decision, recorded
 *   on each row as `setting:maya_explorer_auto_approve`, one id per call, through every rule below.
 *   This module still contains no timer; the 5-minute tick lives in `autoApprove/autoApproveRun.ts`.
 *
 * Each clause of that sentence is a specific defence here, and each one is a specific defect
 * that has already happened in this repository:
 *
 *   a retry      `approve` claims the row with a conditional UPDATE, so the second caller loses
 *                the race and sends nothing.
 *   a replay     `enqueue` is keyed on `idempotency_key`, so composing twice is one row.
 *   a cron       there is NO timer in this module and none may be added. `approvalRequestTimeout
 *                Job.ts` is what one looks like: it approved every expired pending row and
 *                replayed 851 DMs to 52 students. The expiry sweep lives in
 *                `mayaOutboundExpiry.ts` and can write only `expired`.
 *   a timeout    `expires_at` has no path to `approved`. The database rejects a `decided_by`
 *                beginning with `system:`, which is the shape a timer approval has.
 *   a 2nd call   same claim as the retry.
 *   a bulk button  there is no bulk approve function here, and the review page has no control
 *                for one. Approving is one id at a time, on purpose.
 *
 * -- WHY A FAILED DELIVERY IS NOT RETRIED --
 *
 * `approve` moves the row to `sending` before it calls the provider, and a process that dies
 * mid-delivery leaves it there. That is deliberate and it is the safe direction: an automatic
 * retry of an outbound message is exactly the mechanism that produced the 851 replays. A stuck
 * `sending` row is a manual triage item, documented in the handoff, not something this module
 * resolves on its own.
 */

/** How long an undecided message waits before it stops waiting. It expires; it never sends. */
export const OUTBOUND_EXPIRY_DAYS = 7;

export interface MayaOutboundInput {
  /** Opaque id, never an email address. */
  recipientRef: string;
  recipientAddress: string;
  recipientDisplay?: string | null;
  channel: string;
  subject?: string | null;
  /** The exact bytes the provider will receive. Rendered now, not at delivery. */
  body: string;
  composedBy: string;
  capability: string;
  correlationId: string;
  idempotencyKey: string;
}

export interface OutboundEnqueueResult {
  id: string;
  idempotencyKey: string;
  /** True when this compose had already been queued and no second row was written. */
  deduped: boolean;
}

/**
 * Why a decision was refused. Every one is a sentence the console shows, not a 500.
 *
 * The four pacing refusals are a different KIND of no from the five above them, and the
 * difference matters to the reader: the ones above mean "this message cannot be sent", and the
 * pacing ones mean "this message cannot be sent YET". A pacing refusal leaves the row untouched
 * and still awaiting the same decision, so the same click works later.
 */
export type OutboundRefusal =
  | 'row_not_found'
  | 'approver_missing'
  | 'approver_is_non_human'
  | 'approver_not_a_recorded_human'
  | 'body_changed_since_review'
  | 'not_awaiting_approval'
  | PacingRefusal;

export interface OutboundDecisionResult {
  ok: boolean;
  id: string;
  status: MayaOutboundStatus;
  refusal?: OutboundRefusal;
  message?: string;
}

export interface MayaOutboundQueueDeps {
  /** Positive lookup against records we keep. A denylist cannot establish humanity. */
  recordedHumans: (email: string) => Promise<string[]>;
  deliver: (row: MayaOutboundApproval) => Promise<OutboundDelivery>;
  /** How fast, how often and when a message may leave. Read-only; it cannot send anything. */
  pacing: (row: MayaOutboundApproval, stricter?: StricterPacing) => Promise<PacingVerdict>;
  now: () => Date;
}

function defaultDeps(): MayaOutboundQueueDeps {
  return {
    recordedHumans: (email) => resolveRecordedHumans(sequelize, email),
    deliver: deliverOutboundRow,
    pacing: (row, stricter) => evaluatePacing(row, undefined, stricter),
    now: () => new Date(),
  };
}

/** The pin on what was reviewed. Approval transmits these bytes or refuses. */
export function computeBodyHash(body: string): string {
  return crypto.createHash('sha256').update(body, 'utf8').digest('hex');
}

function log(event: string, outcome: 'success' | 'failure', context: Record<string, unknown>): void {
  console.log(JSON.stringify({
    timestamp: new Date().toISOString(), level: outcome === 'failure' ? 'warn' : 'info',
    service: 'maya', event, outcome, ...context,
  }));
}

/**
 * Queue one composed message.
 *
 * Idempotent on `idempotency_key`, enforced by a UNIQUE index rather than by a read-then-write,
 * so two concurrent composes of the same message produce one row and not two. The loser of that
 * race reads the winner's row and reports `deduped`.
 */
export async function enqueueOutbound(
  input: MayaOutboundInput, deps: MayaOutboundQueueDeps = defaultDeps(),
): Promise<OutboundEnqueueResult> {
  const body = input.body ?? '';
  if (body.trim().length === 0) {
    // A row with no body is not an approval of a message. Refusing here rather than storing a
    // placeholder is the whole reason the `review` mode composes before it queues.
    throw new Error('ContractViolation: refusing to queue an outbound message with an empty body');
  }
  const expires = new Date(deps.now().getTime() + OUTBOUND_EXPIRY_DAYS * 24 * 60 * 60 * 1000);
  try {
    const row = await MayaOutboundApproval.create({
      recipient_ref: input.recipientRef,
      recipient_address: input.recipientAddress,
      recipient_display: input.recipientDisplay ?? null,
      channel: input.channel,
      subject: input.subject ?? null,
      body,
      body_hash: computeBodyHash(body),
      composed_by: input.composedBy,
      capability: input.capability,
      correlation_id: input.correlationId,
      idempotency_key: input.idempotencyKey,
      status: 'pending_approval',
      expires_at: expires,
    });
    log('maya_outbound_queued', 'success', {
      correlation_id: input.correlationId,
      context: {
        id: row.id, capability: input.capability, channel: input.channel,
        composed_by: input.composedBy, recipient_ref: input.recipientRef,
      },
    });
    // THE SHADOW RECORD. What the confidence score said at this moment, stored so it can later be
    // compared against the decision a person makes. It is taken HERE, and not on the decision
    // path, because the score's heaviest input counts past human decisions: read it after the
    // click and it includes the click it is supposed to predict.
    //
    // It cannot refuse, delay or alter this enqueue. `recordQueuedScore` never rejects and caps
    // itself with a timeout, and its result is deliberately unused - an evidence log is not
    // allowed to be load-bearing for the thing it observes. Nothing reads a threshold off it;
    // `human_approval` is still the invariant and there is still no control that turns it off.
    //
    // The trailing `.catch` is unreachable if that contract holds, and it is here anyway: the
    // `catch` below reads any exception as the idempotency-key collision, so a foreign error
    // class arriving from another module would be misreported as a dedupe. This enqueue's
    // correctness must not depend on a promise made elsewhere.
    const { recordQueuedScore } = await import('./outboundShadowRecord');
    await recordQueuedScore({
      approvalId: row.id,
      capability: input.capability,
      composedBy: input.composedBy,
      correlationId: input.correlationId,
    }).catch(() => undefined);
    return { id: row.id, idempotencyKey: input.idempotencyKey, deduped: false };
  } catch (err: unknown) {
    if (!(err instanceof UniqueConstraintError)) throw err;
    const existing = await MayaOutboundApproval.findOne({
      where: { idempotency_key: input.idempotencyKey },
    });
    if (!existing) throw err;
    log('maya_outbound_queue_deduped', 'success', {
      correlation_id: input.correlationId,
      context: { id: existing.id, status: existing.status, recipient_ref: input.recipientRef },
    });
    return { id: existing.id, idempotencyKey: input.idempotencyKey, deduped: true };
  }
}

function refuse(id: string, status: MayaOutboundStatus, refusal: OutboundRefusal, message: string): OutboundDecisionResult {
  log('maya_outbound_decision_refused', 'failure', {
    error_class: 'ContractViolation', context: { id, status, refusal },
  });
  return { ok: false, id, status, refusal, message };
}

/**
 * Establish that the decider is a person we hold a record of.
 *
 * The denylist half is not sufficient and that is recorded in `recordedHumans.ts`: the real
 * production timer identity is one letter from a value a denylist would pass. So this is a
 * positive lookup, and `unknown` - the default `approvedBy` elsewhere in this repo - fails it
 * for the same reason any other unrecorded string does.
 */
async function approverProblem(
  approver: string, deps: MayaOutboundQueueDeps,
): Promise<OutboundRefusal | null> {
  const who = (approver ?? '').trim();
  if (!who) return 'approver_missing';
  if (who === 'unknown' || who.startsWith('system:')) return 'approver_is_non_human';
  const found = await deps.recordedHumans(who);
  return found.length > 0 ? null : 'approver_not_a_recorded_human';
}

/**
 * Approve one message and deliver it. One id, one decision, one delivery.
 *
 * The order matters and is not arbitrary: the approver is established, then the body is
 * re-hashed against what was reviewed, then the pacing rules are measured, and only then is the
 * row claimed. A row is never moved out of `pending_approval` by a call that was going to be
 * refused anyway.
 */
export async function approveOutbound(
  id: string, approver: string, note?: string, deps: MayaOutboundQueueDeps = defaultDeps(),
): Promise<OutboundDecisionResult> {
  const row = await MayaOutboundApproval.findByPk(id);
  if (!row) return refuse(id, 'pending_approval', 'row_not_found', `No queued message ${id}`);

  const problem = await approverProblem(approver, deps);
  if (problem) {
    return refuse(id, row.status, problem,
      'Approving a message Maya composed requires a person we hold a record of.');
  }

  // WHAT WAS SHOWN IS WHAT IS SENT. If the stored body no longer hashes to what was pinned at
  // compose time, something edited it after review, and the thing Ali read is not the thing that
  // would go out. Refuse rather than send either version.
  if (computeBodyHash(row.body) !== row.body_hash) {
    return refuse(id, row.status, 'body_changed_since_review',
      'This message changed after it was composed. It was not sent. Compose it again.');
  }

  // PACING, AND IT IS CHECKED HERE RATHER THAN ANYWHERE LATER.
  //
  // Before the claim, deliberately. A pacing refusal must leave the row exactly as it was -
  // `pending_approval`, undecided - so that the same click works once the clock allows it. A
  // check after the claim would park the row in `sending`, which this module never recovers from
  // on its own, and a too-early click would cost the message rather than delaying it.
  //
  // It refuses; it never defers. See `outboundPacing.ts` for why a thing that sends later without
  // a person clicking at that moment is the mechanism that replayed 851 DMs.
  const paced = await deps.pacing(row);
  if (!paced.allowed && paced.refusal) {
    log('maya_outbound_pacing_refused', 'failure', {
      correlation_id: row.correlation_id,
      error_class: 'PacingRefusal',
      context: { id, refusal: paced.refusal, checks: paced.checks },
    });
    return refuse(id, row.status, paced.refusal, paced.message ?? `Refused: ${paced.refusal}`);
  }

  const at = deps.now();
  // THE CLAIM. Only a row still awaiting a decision can be moved, and only one caller can move
  // it, so a double click loses here rather than at the provider.
  const [claimed] = await MayaOutboundApproval.update(
    { status: 'sending', decided_by: approver.trim(), decided_at: at, decision_note: note ?? null, updated_at: at },
    { where: { id, status: 'pending_approval' } },
  );
  if (claimed === 0) {
    const current = await MayaOutboundApproval.findByPk(id);
    return refuse(id, current?.status ?? 'expired', 'not_awaiting_approval',
      `This message is ${current?.status ?? 'gone'}, not awaiting approval. It was not sent again.`);
  }
  await row.reload();
  return deliverClaimed(row, approver.trim(), deps);
}

/**
 * Deliver a row that has ALREADY been claimed (`sending`), and settle it. Shared by the person's
 * approval and the auto-approval so both record sent / withdrawn / failed identically.
 */
async function deliverClaimed(
  row: MayaOutboundApproval, decider: string, deps: MayaOutboundQueueDeps,
): Promise<OutboundDecisionResult> {
  const id = row.id;
  try {
    const delivery = await deps.deliver(row);
    await MayaOutboundApproval.update(
      { status: 'sent', delivered_at: deps.now(), updated_at: deps.now() },
      { where: { id, status: 'sending' } },
    );
    log('maya_outbound_delivered', 'success', {
      correlation_id: row.correlation_id,
      context: {
        id, capability: row.capability, channel: row.channel, decided_by: decider,
        recipient_ref: row.recipient_ref, provider_ref: delivery.providerRef ?? null,
      },
    });
    return { ok: true, id, status: 'sent' };
  } catch (err: unknown) {
    // Stop guard R4 (plan X5): a kill-switch block inside delivery is held, not failed. Matched by the
    // error's `error_class` tag (no import, so this module's import graph is unchanged). The row takes
    // the terminal not-sent `withdrawn` with reason kill_switch; nothing releases it automatically.
    if ((err as { error_class?: unknown } | null)?.error_class === 'AutomatedSendBlocked') {
      await MayaOutboundApproval.update(
        { status: 'withdrawn', failure_reason: 'kill_switch', updated_at: deps.now() },
        { where: { id, status: 'sending' } },
      );
      log('maya_outbound_held_kill_switch', 'failure', {
        correlation_id: row.correlation_id, error_class: 'AutomatedSendBlocked',
        context: { id, capability: row.capability, channel: row.channel, recipient_ref: row.recipient_ref },
      });
      return { ok: false, id, status: 'withdrawn', message: 'Automated sending is stopped (kill switch). Nothing was sent.' };
    }
    const errorClass = classifyError(err);
    await MayaOutboundApproval.update(
      { status: 'failed', failure_reason: errorClass, updated_at: deps.now() },
      { where: { id, status: 'sending' } },
    );
    log('maya_outbound_delivery_failed', 'failure', {
      correlation_id: row.correlation_id, error_class: errorClass,
      context: { id, capability: row.capability, channel: row.channel, recipient_ref: row.recipient_ref },
    });
    // NOT rethrown and NOT retried. The row records the failure and a person decides what to do.
    return { ok: false, id, status: 'failed', message: `Delivery failed (${errorClass}). Nothing was sent.` };
  }
}

/**
 * The ONE exception to "a person decides": an Explorer Growth email approved by Ali's standing
 * setting (`maya_explorer_auto_approve`, Ali 2026-12-21, option A: locked until the evidence floor).
 *
 * Narrow on purpose. One id per call, never a list. Only `explorer_growth:` rows. The decider is a
 * fixed `setting:` string that cannot be passed in, so no caller can label a machine decision as a
 * person. Then exactly what a person's click runs, in the same order: body re-hash, pacing (gap,
 * cadence, ceiling, window), the conditional claim, and delivery through the same guards (kill
 * switch, consent, the Explorer send guards, send-once). Which rows are ELIGIBLE, and the dials, live
 * in `autoApprove/`; only `autoApproveRun.ts` may call this, and a test pins that.
 *
 * `stricter` carries Ali's pacing dials (2026-12-22). `evaluatePacing` clamps them, so they can
 * only make the gap, cadence and window stricter than a person's click gets, never looser.
 * The lane is set HERE, not taken from the caller: Explorer auto-sends are paced 1 minute apart
 * with their own 660-a-day ceiling (Ali, 2026-12-26), and only this function can say so.
 */
export async function autoApproveExplorerOutbound(
  id: string, note: string, deps: MayaOutboundQueueDeps = defaultDeps(), stricter: StricterPacing = {},
): Promise<OutboundDecisionResult> {
  const { AUTO_APPROVE_DECIDER } = await import('./autoApprove/autoApproveSettings');
  const row = await MayaOutboundApproval.findByPk(id);
  if (!row) return refuse(id, 'pending_approval', 'row_not_found', `No queued message ${id}`);
  if (!String(row.composed_by || '').startsWith('explorer_growth:')) {
    return refuse(id, row.status, 'approver_is_non_human', 'Only Explorer Growth email may be auto-approved.');
  }
  if (computeBodyHash(row.body) !== row.body_hash) {
    return refuse(id, row.status, 'body_changed_since_review', 'This message changed after it was composed. It was not sent.');
  }
  const paced = await deps.pacing(row, { ...stricter, lane: 'explorer_auto' });
  if (!paced.allowed && paced.refusal) {
    return refuse(id, row.status, paced.refusal, paced.message ?? `Refused: ${paced.refusal}`);
  }
  const at = deps.now();
  const [claimed] = await MayaOutboundApproval.update(
    { status: 'sending', decided_by: AUTO_APPROVE_DECIDER, decided_at: at, decision_note: note, updated_at: at },
    { where: { id, status: 'pending_approval' } },
  );
  if (claimed === 0) {
    const current = await MayaOutboundApproval.findByPk(id);
    return refuse(id, current?.status ?? 'expired', 'not_awaiting_approval', 'Not awaiting approval. It was not sent again.');
  }
  await row.reload();
  return deliverClaimed(row, AUTO_APPROVE_DECIDER, deps);
}

/** Say no. Terminal, and the row keeps who said it and why. */
export async function rejectOutbound(
  id: string, approver: string, note: string, deps: MayaOutboundQueueDeps = defaultDeps(),
): Promise<OutboundDecisionResult> {
  const problem = await approverProblem(approver, deps);
  if (problem) return refuse(id, 'pending_approval', problem, 'A rejection is a person\'s decision too.');
  const at = deps.now();
  const [claimed] = await MayaOutboundApproval.update(
    { status: 'rejected', decided_by: approver.trim(), decided_at: at, decision_note: note, updated_at: at },
    { where: { id, status: 'pending_approval' } },
  );
  if (claimed === 0) {
    const current = await MayaOutboundApproval.findByPk(id);
    if (!current) return refuse(id, 'pending_approval', 'row_not_found', `No queued message ${id}`);
    return refuse(id, current.status, 'not_awaiting_approval', `This message is already ${current.status}.`);
  }
  log('maya_outbound_rejected', 'success', { context: { id, decided_by: approver.trim() } });
  return { ok: true, id, status: 'rejected' };
}

/**
 * The COMPOSING side pulling a message back before anyone decided it.
 *
 * Not a decision, so it needs no approver: nothing is delivered and nothing reaches a person.
 * Keyed on the idempotency key rather than the id because the caller withdrawing it is the one
 * that composed it, and that is the handle it holds.
 */
export async function withdrawOutbound(
  idempotencyKey: string, reason: string, deps: MayaOutboundQueueDeps = defaultDeps(),
): Promise<OutboundDecisionResult> {
  const at = deps.now();
  const [claimed] = await MayaOutboundApproval.update(
    { status: 'withdrawn', decision_note: reason, updated_at: at },
    { where: { idempotency_key: idempotencyKey, status: 'pending_approval' } },
  );
  const row = await MayaOutboundApproval.findOne({ where: { idempotency_key: idempotencyKey } });
  if (!row) return refuse(idempotencyKey, 'pending_approval', 'row_not_found', 'No such queued message');
  if (claimed === 0) {
    return refuse(row.id, row.status, 'not_awaiting_approval', `This message is already ${row.status}.`);
  }
  log('maya_outbound_withdrawn', 'success', { context: { id: row.id, reason } });
  return { ok: true, id: row.id, status: 'withdrawn' };
}

/**
 * What is waiting for a person, oldest first. One screen, one message at a time.
 *
 * ## WHY THIS TAKES AN OFFSET, AND WHY IT IS NOT A BULK CONTROL - 2026-12-05
 *
 * On 2026-12-05 the queue held 802 rows and the reader was served 50 of them, with no
 * indication the other 752 existed: the route reported `count: rows.length`, which is the size
 * of the page, not the size of the queue. A reviewer who cleared what was on screen would have
 * believed the queue was empty.
 *
 * Paging is therefore a HONESTY fix, not a convenience one. It changes what a reader can see,
 * and deliberately not what they can do in one action: there is still no bulk approve in this
 * module and there must never be one (see the invariant at the top of this file). Reading 802
 * messages fifty at a time and deciding each one is the intended cost of sending 802 emails.
 *
 * The 200 ceiling stays. It bounds one response, and nothing above it is a page a human reads.
 */
export async function listPendingOutbound(limit = 50, offset = 0): Promise<MayaOutboundApproval[]> {
  return MayaOutboundApproval.findAll({
    where: { status: 'pending_approval' },
    order: [['created_at', 'ASC']],
    limit: Math.min(Math.max(limit, 1), 200),
    // Negative or fractional input would make Sequelize emit a broken OFFSET; clamped here
    // rather than trusted from the route, because this function is exported.
    offset: Math.max(0, Math.floor(offset) || 0),
  });
}

/**
 * How many are waiting IN TOTAL, independent of any page.
 *
 * Separate from the list on purpose. The defect this repairs was a route returning the page
 * length under the name `count`, and the only way a page length cannot be mistaken for a total
 * is for the total to be its own query over the same predicate.
 */
export async function countPendingOutbound(): Promise<number> {
  return MayaOutboundApproval.count({ where: { status: 'pending_approval' } });
}
