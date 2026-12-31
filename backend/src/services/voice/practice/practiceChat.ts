/**
 * Voice Studio practice chat: talk to an agent's PUBLISHED version in text, the way a caller would on its phone
 * line. Ali asked for it (2026-12-31) to rehearse the whole flow without placing a call.
 *
 * Same as a call: the session is built by the same function an inbound call uses (testlab/versionSession.ts:
 * the version's prompt and greeting, the call rules, its knowledge and allowed tools), the reply comes from the
 * same Engine A model (VoiceLlm), and an answer gets the same number of tool rounds (MAX_TOOL_ROUNDS).
 * Different from a call, on purpose:
 *   - Nothing acts. A tool that is not read-only (a transfer, a booking, a webhook write) is NOT run; the model
 *     is told it did not run, and the screen shows that it would have been used.
 *   - Stateless. The browser sends the conversation so far (text only); nothing is stored, nothing is logged
 *     but the event, the agent and the error class. Earlier lookups are not carried between turns (a call keeps
 *     them), so the agent may look the same thing up twice.
 *   - No speech: no interruptions, no speech-to-text mistakes. Practice the words here, the voice on a call.
 * Failure: a model error or refusal comes back as a labeled reply, never as a thrown error.
 */
import type { CallSessionSpec } from '../rollout/callSessions';
import type { VoiceLlm, VoiceMessage } from '../engines/claudeVoiceLlm';
import { ToolBroker, type RegisteredTool } from '../engines/toolBroker';
import { MAX_TOOL_ROUNDS, roundRequest } from '../engines/answerRounds';
import { guardText, PriceSources } from '../engines/priceGuard';

export { MAX_TOOL_ROUNDS }; // the phone engine's limit, from the same module (answerRounds.ts)
export const MAX_CALLER_TURNS = 30;
export const MAX_LINE_CHARS = 1000;
export const LOOKUP_EXCERPT = 600;

export interface PracticeLine { role: 'caller' | 'agent'; text: string }
export interface PracticeToolUse { tool: string; question: string | null; ran: boolean; result: string }
export type PracticeReply =
  | { ok: true; reply: string; tools: PracticeToolUse[]; blockedPrices?: number }
  | { ok: false; reply: string; errorClass: string; tools: PracticeToolUse[] };

export const notRunMessage = (name: string): string =>
  `This is a practice chat, so the ${name} action was NOT performed. Tell the caller, in one sentence, what would happen next on a real call.`;

/** The session's tools for practice: read-only tools run as on a call; every other tool is replaced by a no-op. Pure. */
export function practiceTools(tools: readonly RegisteredTool[]): RegisteredTool[] {
  return tools.map((t) => (t.readOnly ? t : { ...t, readOnly: true, run: async () => notRunMessage(t.def.name) }));
}

/** The model's history: what the caller heard first (the greeting), then the conversation. Pure. */
export function practiceHistory(greeting: string, lines: readonly PracticeLine[]): VoiceMessage[] {
  return [
    { role: 'user', content: '(call connected)' },
    { role: 'assistant', content: greeting },
    ...lines.map((l): VoiceMessage => ({ role: l.role === 'caller' ? 'user' : 'assistant', content: l.text })),
  ];
}

/** One agent answer to the caller's last line. Never throws. */
export async function practiceTurn(spec: CallSessionSpec, lines: readonly PracticeLine[], llm: VoiceLlm, timeoutMs = 30_000): Promise<PracticeReply> {
  const original = new Map(spec.tools.map((t) => [t.def.name, t]));
  const broker = new ToolBroker(practiceTools(spec.tools));
  if (spec.profile.maxToolCalls !== undefined) broker.limitCalls(spec.profile.maxToolCalls);
  const history = practiceHistory(spec.profile.greeting, lines);
  const used: PracticeToolUse[] = [];
  const signal = AbortSignal.timeout(timeoutMs);
  let said = '';
  let blockedPrices = 0;
  // the same price guard a call runs: what the caller hears, not what the model wrote
  const prices = new PriceSources(spec.profile.system, spec.profile.greeting, ...lines.map((l) => l.text));
  for (let round = 0; round <= MAX_TOOL_ROUNDS; round++) {
    const r = await llm.streamTurn({ ...roundRequest(spec.profile.system, round, () => broker.defs()), messages: history, signal, onText: () => undefined });
    if (!r.ok) return { ok: false, reply: '(The agent could not answer. On a call it would say: "Sorry, I had trouble with that. Could you say it again?")', errorClass: r.errorClass, tools: used };
    const heard = guardText(r.text, prices);
    blockedPrices += heard.blocked;
    said = [said, heard.text].filter(Boolean).join(' '); // a caller hears every round ("Let me check..." then the answer)
    if (r.stopReason === 'refusal') return { ok: false, reply: "(The model declined. On a call the agent would say: \"I can't help with that one, but a teammate can follow up.\")", errorClass: 'Refusal', tools: used };
    if (r.stopReason !== 'tool_use' || r.toolCalls.length === 0) return { ok: true, reply: said || '(no reply)', tools: used, ...(blockedPrices ? { blockedPrices } : {}) };
    const results = await Promise.all(r.toolCalls.map(async (c) => {
      const out = await broker.run(c.id, c.name, c.input);
      prices.add(out.content);
      const q = (c.input as { question?: unknown } | null)?.question;
      used.push({ tool: c.name, question: typeof q === 'string' ? q : null, ran: original.get(c.name)?.readOnly ?? false, result: out.content.slice(0, LOOKUP_EXCERPT) });
      return { type: 'tool_result' as const, tool_use_id: c.id, content: out.content, is_error: out.isError };
    }));
    history.push({ role: 'assistant', content: r.assistantContent }, { role: 'user', content: results });
  }
  return { ok: false, reply: '(The agent used every tool round without answering. On a call it would apologize and ask again.)', errorClass: 'ToolRoundsExhausted', tools: used };
}

/** The conversation as the post-call steps read it ("Agent: ..." / "Caller: ..."), greeting first. Pure. */
export function practiceTranscript(greeting: string, lines: readonly PracticeLine[]): string {
  return [`Agent: ${greeting}`, ...lines.map((l) => `${l.role === 'caller' ? 'Caller' : 'Agent'}: ${l.text.replace(/\s+/g, ' ')}`)].join('\n');
}
