/**
 * Stop guard R4 stop B for Maya's purpose emails, moved out of mayaEmailService.ts (plan X4:
 * that file is oversize, so it keeps only the call site).
 *
 * `deps.mode()` in sendMayaEmailForPurpose is stop A (strict kill-switch read in
 * mayaPromotion.resolveMayaMode), but the ledger claim sits between it and the provider, so the
 * stop is read again here. When it holds, the claimed row is marked undelivered with detail
 * `kill_switch`: that ledger's terminal not-sent state (no retry after a claim), so nothing is
 * released when the stop clears (X5). A failed mark is logged, never swallowed.
 *
 * The reader is imported lazily, exactly as the inline code did, so loading mayaEmailService
 * does not load the kill-switch reader's dependencies.
 */
export type MayaEmailLog = (
  event: string,
  outcome: 'success' | 'failure',
  context: Record<string, unknown>,
  err?: unknown,
) => void;

/** Answers true when the send must not happen; the row has then been marked (or the failure logged). */
export async function heldByMayaEmailStop(
  idempotencyKey: string,
  markFailed: (idempotencyKey: string, detail: string) => Promise<void>,
  log: MayaEmailLog,
  context: Record<string, unknown>,
): Promise<boolean> {
  const { readAutomatedSendStop } = await import('../automatedSendStop');
  const stop = await readAutomatedSendStop('maya_email');
  if (!stop.stopped) return false;
  log('maya_email_held_kill_switch', 'failure', { ...context, idempotency_key: idempotencyKey, cause: stop.cause });
  await markFailed(idempotencyKey, 'kill_switch').catch((e: unknown) => log(
    'maya_email_mark_failed_failed', 'failure', { ...context, idempotency_key: idempotencyKey }, e,
  ));
  return true;
}
