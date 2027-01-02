/**
 * How one agent answer spends its tool rounds. Shared by the phone engine (conversationRelayEngine.ts)
 * and the Voice Lab practice chat (practice/practiceChat.ts), so practice behaves exactly like a call.
 *
 * An answer gets MAX_TOOL_ROUNDS rounds with tools, then one last round without them. That last round
 * used to drop the tools silently, and the model, still believing it could look things up, would end the
 * answer with "Let me check on that for you." and nothing after it: the caller heard a promise and
 * silence (found in the practice chat, Dec 31). The last round now says, in the system prompt, that
 * nothing more can be looked up and how to answer instead. Pure; no I/O.
 */
import type { VoiceToolDef } from './claudeVoiceLlm';

export const MAX_TOOL_ROUNDS = 2;

export const FINAL_ROUND_NOTE = [
  'For this answer you cannot look anything else up.',
  'Answer now, using only what the caller said and what you already found.',
  "If something was not covered, say plainly that you don't have that detail and offer to have someone follow up.",
  "Never say you will check, look it up, or get back to them in a moment: the caller would hear that and then silence.",
].join(' ');

/** What one round of an answer sends the model: tools while rounds remain; on the last round, none and the note. */
export function roundRequest(system: string, round: number, defs: () => VoiceToolDef[]): { system: string; tools: VoiceToolDef[] } {
  return round < MAX_TOOL_ROUNDS ? { system, tools: defs() } : { system: `${system}\n\n${FINAL_ROUND_NOTE}`, tools: [] };
}
