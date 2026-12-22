/**
 * Synthflow retirement switch (one place every Synthflow network call asks).
 *
 * WHY: the Synthflow plan was cancelled on 2026-12-19 (Kes to Ali: inbound calls now go to the
 * GHL AI Receptionist). After that date any request to api.synthflow.ai is at best a wasted
 * call and at worst a false "voice is down" health alert or a dial attempt on a dead account.
 * The direct engines (voice/rollout, VOICE_ROLLOUT_PATHS) replace it and never call Synthflow.
 *
 * Contract: `isSynthflowRetired()` is TRUE unless SYNTHFLOW_RETIRED is exactly "false".
 * It fails closed: an unset, empty or misspelled value keeps Synthflow retired. The escape
 * hatch exists only for rollback, so the code change can be undone by env without a revert.
 *
 * What this does NOT do: it does not remove the inbound webhook route (a late callback from
 * Synthflow is still accepted and recorded), and it does not touch the direct engines.
 * Full removal of the Synthflow runtime is VS5.4 (T036) in the voice build plan.
 */
export const SYNTHFLOW_RETIRED_REASON = 'synthflow_retired' as const;

export function isSynthflowRetired(envValue: string | undefined = process.env.SYNTHFLOW_RETIRED): boolean {
  return String(envValue ?? '').trim().toLowerCase() !== 'false';
}

/** The health check reported in place of the Synthflow ping while retired (severity ok, never critical). */
export function retiredHealthCheck(): { name: 'synthflow_api'; severity: 'ok'; detail: string } {
  return { name: 'synthflow_api', severity: 'ok', detail: 'Synthflow retired (plan cancelled 2026-12-19); not checked. Outbound voice runs on the direct engines.' };
}

/** One structured log line per refused Synthflow request, so the skip is visible, never silent. */
export function logSynthflowRetiredSkip(operation: string, context: Record<string, unknown> = {}): void {
  console.warn(JSON.stringify({
    timestamp: new Date().toISOString(),
    level: 'warn',
    service: 'synthflow',
    event: 'synthflow_retired_skip',
    outcome: 'skipped',
    context: { operation, ...context },
  }));
}
