/**
 * AB3.4: the server side of a browser test call's time limit. When the call connects, a hang-up is scheduled
 * for its limit. In memory and unref'd (it never holds the process open); the console's own timer ends the call
 * too, so a restart mid-call still ends it. Hanging up a call that already ended is a no-op at Twilio. A failure
 * is logged with its class, never thrown (it runs on a timer, with no caller to catch it).
 */
export function scheduleHangup(callSid: string, seconds: number, callId: string, log: (l: Record<string, unknown>) => void,
  hangup: (sid: string) => Promise<void>): void {
  const t = setTimeout(() => {
    hangup(callSid).then(
      () => log({ level: 'info', event: 'voice_browser_time_limit', outcome: 'success', call_id: callId, seconds }),
      (e: Error) => log({ level: 'error', event: 'voice_browser_time_limit_failed', outcome: 'failure', error_class: e.name || 'UpstreamUnavailable', call_id: callId }));
  }, seconds * 1000);
  t.unref?.();
}
