/**
 * Stop guard D17: how an automated voice-call caller records a call the kill
 * switch stopped.
 *
 * `triggerVoiceCall` is unchanged (plan D17): when the lenient flag read says
 * "on" it returns `{ success: true, data: { skipped: true, reason:
 * 'kill_switch_active' } }`, so no caller retries or falls back. A caller that
 * only tests `success` would record that as a placed call. This module lets
 * the caller recognise the skip and record it as BLOCKED instead.
 *
 * `automation_logs.status` is ENUM('success','failed') and the plan forbids a
 * schema change or a substitute status (X3), so a blocked call writes NO
 * automation_logs row; it writes one structured log line instead. It is never
 * recorded as success and never as failed.
 */
export interface VoiceCallResultLike {
  success: boolean;
  data?: { skipped?: boolean; reason?: string } | unknown;
}

/** True only for triggerVoiceCall's kill-switch skip. Other skips (feature off, path not allowed) are not blocks. */
export function isKillSwitchSkip(result: VoiceCallResultLike): boolean {
  const data = result.data as { skipped?: unknown; reason?: unknown } | undefined;
  return result.success === true && !!data && data.skipped === true && data.reason === 'kill_switch_active';
}

/** One JSON line; ids only, never a name, phone number or prompt. */
export function logVoiceCallBlocked(
  source: string,
  relatedType: string,
  relatedId: string,
  cause: 'flag_on' | 'unreadable',
): void {
  console.warn(JSON.stringify({
    timestamp: new Date().toISOString(),
    level: 'warn',
    service: 'backend',
    event: 'automated_voice_call.blocked',
    outcome: 'partial',
    error_class: 'AutomatedSendBlocked',
    context: { source, related_type: relatedType, related_id: relatedId, cause },
  }));
}
