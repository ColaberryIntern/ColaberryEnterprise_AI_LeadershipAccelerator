/**
 * One structured log line for "an automated sender stopped because the kill
 * switch is on or unreadable" (stop-guard R4). The reader itself lives in
 * automatedSendStop.ts; this only records what the sender did with the answer.
 *
 * `stage` says where the sender stopped: 'A' = before any state change
 * (claim, ticket, model call), 'B' = immediately before the provider call.
 * `context` carries ids only: never an address, phone number or message body.
 */
export type HeldStage = 'A' | 'B';

export function logAutomatedSendHeld(
  source: string,
  stage: HeldStage,
  cause: 'flag_on' | 'unreadable',
  context: Record<string, string | number | null | undefined> = {},
): void {
  console.warn(JSON.stringify({
    timestamp: new Date().toISOString(),
    level: 'warn',
    service: 'backend',
    event: 'automated_send.held',
    outcome: 'partial',
    error_class: 'AutomatedSendBlocked',
    context: { source, stage, cause, ...context },
  }));
}
