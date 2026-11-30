/**
 * What happens when Twilio's async answering-machine detection says a MACHINE answered an outbound call.
 *
 *   VOICE_MACHINE_DETECTION=record (default): nothing beyond the record (the verdict is already stored as
 *     the call's answeredBy). Detection can misread a person; hanging up on one is worse than talking to a
 *     voicemail, so ending calls waits for the owner to see real detection rates.
 *   hangup: end the call through the carrier. One attempt, no retry: a hang-up that fails leaves the call
 *     to its own maximum duration, which is the bound it had before detection existed.
 *   off: detection is never requested, so this is never called.
 *
 * Called at most once per call: only when the verdict's event was newly inserted (a redelivered callback
 * is a duplicate). Never throws.
 */
import { hangupThroughCarrier } from '../gateway/directEngineProvider';
import { loadVoiceConfig } from '../voiceConfig';

export interface MachineAnswerDeps {
  mode: () => 'off' | 'record' | 'hangup';
  hangup: (providerCallId: string) => Promise<void>;
  log: (line: Record<string, unknown>) => void;
}

export async function onMachineAnswered(callId: string, providerCallId: string, d: MachineAnswerDeps): Promise<'recorded' | 'hung_up' | 'hangup_failed'> {
  const mode = d.mode();
  if (mode !== 'hangup') {
    d.log({ level: 'info', service: 'voice-studio', event: 'voice_machine_answered', outcome: 'success', call_id: callId, action: 'recorded' });
    return 'recorded';
  }
  try {
    await d.hangup(providerCallId);
    d.log({ level: 'info', service: 'voice-studio', event: 'voice_machine_answered', outcome: 'success', call_id: callId, action: 'hung_up' });
    return 'hung_up';
  } catch (e) {
    d.log({ level: 'warn', service: 'voice-studio', event: 'voice_machine_hangup_failed', outcome: 'failure', error_class: (e as { errorClass?: string; name?: string })?.errorClass || (e as { name?: string })?.name || 'UpstreamUnavailable', call_id: callId });
    return 'hangup_failed';
  }
}

export const productionMachineAnswerDeps = (log: MachineAnswerDeps['log']): MachineAnswerDeps => ({
  mode: () => loadVoiceConfig().VOICE_MACHINE_DETECTION,
  hangup: hangupThroughCarrier,
  log,
});
