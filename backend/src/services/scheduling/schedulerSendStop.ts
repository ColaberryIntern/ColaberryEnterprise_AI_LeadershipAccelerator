/**
 * Stop guard R4: the one-line check schedulerService.ts's in-process senders use.
 *
 * schedulerService.ts is a grandfathered oversize file, so its edits are
 * call-site only (plan X4): each sender calls `heldBySendStop(...)` and returns
 * or skips when it answers true. The reader is the shared strict one
 * (automatedSendStop.ts: unreadable counts as stopped, never throws); this
 * wrapper only adds the one structured `automated_send.held` log line.
 */
import { readAutomatedSendStop } from '../automatedSendStop';
import { logAutomatedSendHeld, type HeldStage } from '../automatedSendHeldLog';

export async function heldBySendStop(
  source: string,
  stage: HeldStage,
  context: Record<string, string | number | null | undefined> = {},
): Promise<boolean> {
  const stop = await readAutomatedSendStop(source);
  if (stop.stopped) logAutomatedSendHeld(source, stage, stop.cause, context);
  return stop.stopped;
}
