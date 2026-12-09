/**
 * Kill-switch stop for Cora's support-inbox auto-reply (stop-guard X1/X2/X5).
 *
 * WHY A SEPARATE MODULE. coraAgentService.ts is over the 500-line ceiling, so
 * the gating lives here (plan X4) and the service only calls it twice:
 *  - stop A at the very start of `handleCoraInquiry`, before the loop guards'
 *    audit row, the circuit breaker, the thread reservation and the model call;
 *  - stop B immediately before `sendCoraReplyViaGmail`.
 * Both ask the one strict reader, `readAutomatedSendStop('cora_reply')`; a
 * switch that cannot be read counts as stopped (fail closed).
 *
 * THE HELD STATE (X3: existing values only; X5: terminal, never released).
 *  1. The thread is reserved in `cora_reply_logs` (the existing reserve-then-
 *     send dedup row). Stage A writes it; at stage B the caller already wrote it.
 *     Every later Cora run on that thread finds `created: false` and skips as a
 *     duplicate, so nothing held is ever sent automatically after the stop.
 *  2. One `cora_reply_skipped` audit row (an existing action) with
 *     `reason: 'kill_switch'`, the cause and the stage.
 *  3. The caller returns `{ archive: false }`, so the dispatcher moves the email
 *     to the human INBOX (existing state) instead of archiving it. A person
 *     answers by hand; people's own sends are not stopped.
 * A failure writing 1 or 2 is logged and the reply is still held: the send is
 * what matters, and the email still goes to a person.
 *
 * NOT HANDLED. A Gmail send already in flight when the switch turns on.
 */
import CoraReplyLog from '../../models/CoraReplyLog';
import { readAutomatedSendStop } from '../automatedSendStop';
import { classifyError } from '../../utils/errorClassifier';
import { logAuditEvent } from './inboxAuditService';

export type CoraStopStage = 'A' | 'B';

/** The disposition the dispatcher reads: keep it for a human, never archive. */
export const CORA_HELD_DISPOSITION = { archive: false, handoffReason: 'cora_skipped_kill_switch' } as const;

export interface CoraStopEmail {
  id: string;
  provider_message_id: string;
  provider_thread_id: string | null;
}

function logLine(level: 'warn' | 'error', event: string, extra: Record<string, unknown>): void {
  const line = JSON.stringify({ timestamp: new Date().toISOString(), level, service: 'backend', event, ...extra });
  if (level === 'error') console.error(line); else console.warn(line);
}

async function recordHeld(stage: CoraStopStage, cause: 'flag_on' | 'unreadable', email: CoraStopEmail): Promise<void> {
  const threadKey = email.provider_thread_id || email.provider_message_id;
  if (stage === 'A') {
    try {
      await CoraReplyLog.findOrCreate({ where: { thread_key: threadKey }, defaults: { thread_key: threadKey, email_id: email.id } });
    } catch (err: unknown) {
      logLine('error', 'cora_reply.held_reservation_failed', { outcome: 'failure', error_class: classifyError(err), context: { email_id: email.id, stage } });
    }
  }
  try {
    await logAuditEvent({
      email_id: email.id,
      action: 'cora_reply_skipped',
      new_state: 'INBOX',
      actor: 'cora',
      metadata: { reason: 'kill_switch', cause, stage },
    });
  } catch (err: unknown) {
    logLine('error', 'cora_reply.held_audit_failed', { outcome: 'failure', error_class: classifyError(err), context: { email_id: email.id, stage } });
  }
}

/**
 * Ask the stop. Returns true when Cora must not reply (and has already
 * recorded the held state); false when the switch is clear.
 */
export async function coraReplyHeldByStop(stage: CoraStopStage, email: CoraStopEmail): Promise<boolean> {
  const verdict = await readAutomatedSendStop('cora_reply');
  if (!verdict.stopped) return false;
  // Ids only: no address, subject or body.
  logLine('warn', 'cora_reply.held_by_stop', {
    outcome: 'partial',
    error_class: 'AutomatedSendBlocked',
    context: { source: 'cora_reply', stage, cause: verdict.cause, email_id: email.id },
  });
  await recordHeld(stage, verdict.cause, email);
  return true;
}
