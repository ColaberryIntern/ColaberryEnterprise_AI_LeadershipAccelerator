/**
 * The tools each engine registers on a live call. Its own module (AB1.3 hardening) so the voice runtime
 * and the Test Lab both depend on it, instead of on each other (a circular import the verifier flagged).
 *
 * Engine A also gets transfer_to_human (VS3.2): it acts on the transfer control by ending the relay
 * session with handoffData. Engine B does not handle that control yet, so it does NOT get the tool
 * (it would announce a transfer that never happens). Unset VOICE_TRANSFER_NUMBER = a callback offer.
 */
import { getAvailableSlots } from '../../calendarService';
import { admissionsCalendar } from '../../calendarTarget';
import { loadVoiceConfig } from '../voiceConfig';
import { toolsNotSwitchedOff } from '../profiles/voiceToolPolicy';
import { transferToHumanTool } from '../transfer/transferTool';
import { nextOpenSlotsTool } from './toolBroker';

export const slotTools = () => toolsNotSwitchedOff([nextOpenSlotsTool(() => getAvailableSlots(14, admissionsCalendar()))]);

export const relayTools = () => toolsNotSwitchedOff([
  nextOpenSlotsTool(() => getAvailableSlots(14, admissionsCalendar())),
  transferToHumanTool(() => loadVoiceConfig().VOICE_TRANSFER_NUMBER),
]);

/** AB1.3: the tools each engine registers on a real call (Engine B has no transfer tool). */
export const registeredToolsFor = (engine: 'conversation_relay' | 'openai_realtime') => (engine === 'conversation_relay' ? relayTools() : slotTools());
