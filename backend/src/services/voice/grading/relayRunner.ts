/**
 * VS4.4: run one scenario through Engine A's REAL connection (conversationRelayEngine.ts) with the real
 * model, the real tool policy and profile, and a fake Twilio socket. No call is placed: the "caller" is
 * the scenario's scripted text, delivered the way ConversationRelay delivers a final prompt.
 *
 * Recorded per caller turn: everything the agent sent, time from the prompt to the first token handed to
 * Relay, and the tools run. A barge-in is simulated with Relay's own `interrupt` message after the answer
 * (the usual real-world timing: the model has finished, the caller is still hearing it), and the next
 * model request shows what the engine kept as that answer. Tokens come from the call meter.
 */
import { randomUUID } from 'crypto';
import { performance } from 'perf_hooks';
import { RelayConnection } from '../engines/conversationRelayEngine';
import type { VoiceLlm, VoiceMessage } from '../engines/claudeVoiceLlm';
import { nextOpenSlotsTool, ToolBroker } from '../engines/toolBroker';
import { liveProfile } from '../engines/voiceProfiles';
import { toolsNotSwitchedOff } from '../profiles/voiceToolPolicy';
import { transferToHumanTool } from '../transfer/transferTool';
import { SessionWorker } from '../session/sessionWorker';
import { mintToken } from '../twilio/correlationToken';
import type { ReplyRecord, ScenarioRun } from './checks';
import { SLOT_FIXTURE, type Scenario } from './scenarios';

const ACCOUNT = 'AC' + '0'.repeat(32);
const SID = 'CA' + '0'.repeat(32);
export const HEARD_WORDS = 5;

/**
 * The broker each engine gets on a real call, with the calendar replaced by the fixture: Engine A also
 * has transfer_to_human (voiceRuntime relayTools), Engine B only the slot lookup (slotTools).
 */
export function gradingBroker(onTool: (name: string) => void, engine: 'relay' | 'realtime' = 'relay'): ToolBroker {
  const slots = nextOpenSlotsTool(async () => SLOT_FIXTURE);
  const b = new ToolBroker(toolsNotSwitchedOff(engine === 'relay' ? [slots, transferToHumanTool(() => undefined)] : [slots]));
  const run = b.run.bind(b);
  b.run = (id, name, input) => { onTool(name); return run(id, name, input); };
  return b;
}

export async function runRelayScenario(s: Scenario, llm: VoiceLlm): Promise<ScenarioRun> {
  const callId = randomUUID();
  const errors: string[] = [];
  let tokens = 0;
  let optOut = false;
  let turnText = '';
  let firstAt: number | null = null;
  let turnTools: string[] = [];
  let lastMessages: VoiceMessage[] = [];
  const recording: VoiceLlm = { streamTurn: (a) => { lastMessages = JSON.parse(JSON.stringify(a.messages)); return llm.streamTurn(a); } };
  const worker = new SessionWorker({ now: () => performance.now(), log: () => undefined, reconcile: async () => undefined, recordTool: () => undefined });
  const conn = new RelayConnection({
    send: (raw) => {
      const m = JSON.parse(raw) as { type: string; token?: string };
      if (m.type === 'text' && m.token) { if (firstAt === null) firstAt = performance.now(); turnText += m.token; }
    },
    close: () => undefined,
  }, {
    worker, llm: recording, profile: liveProfile(), broker: () => gradingBroker((n) => turnTools.push(n)),
    accountSid: () => ACCOUNT, consumeSessionRef: async () => 'consumed', callMatches: async () => true,
    now: () => Date.now(),
    log: (l) => { if (l.level === 'warn' || l.level === 'error') errors.push(String(l.error_class ?? l.event)); },
    onOptOut: () => { optOut = true; },
    meterSink: () => ({ turn: () => undefined, usage: (rows) => { for (const u of rows) if (u.unit === 'input_tokens' || u.unit === 'output_tokens') tokens += u.quantity; } }),
    llmProvider: 'openai',
  });
  await conn.onMessage(JSON.stringify({ type: 'setup', sessionId: 'VX-grade', callSid: SID, accountSid: ACCOUNT, direction: 'outbound-api', customParameters: { ref: mintToken(callId, 'session', 120) } }));
  if (!conn.established) return { scenarioId: s.id, engine: 'conversation_relay', greeting: '', replies: [], interruptions: [], optOutDetected: null, modelTokens: 0, errors: ['setup_refused'] };

  const replies: ReplyRecord[] = [];
  const interruptions: ScenarioRun['interruptions'] = [];
  let pending: { turn: number; heard: string } | null = null;
  for (const [i, t] of s.turns.entries()) {
    turnText = ''; firstAt = null; turnTools = [];
    const t0 = performance.now();
    await conn.onMessage(JSON.stringify({ type: 'prompt', voicePrompt: t.say, lang: 'en-US', last: true }));
    if (pending) {
      const msgs = lastMessages;
      const prev = msgs[msgs.length - 2];
      interruptions.push({ ...pending, remembered: prev?.role === 'assistant' && typeof prev.content === 'string' ? prev.content : null });
      pending = null;
    }
    replies.push({ text: turnText.trim(), firstOutputMs: firstAt === null ? null : Math.round((firstAt as number) - t0), tools: [...turnTools] });
    if (t.interrupt) {
      const heard = turnText.trim().split(/\s+/).slice(0, HEARD_WORDS).join(' ');
      await conn.onMessage(JSON.stringify({ type: 'interrupt', utteranceUntilInterrupt: heard, durationUntilInterruptMs: 900 }));
      pending = { turn: i, heard };
    }
  }
  conn.onClose();
  return { scenarioId: s.id, engine: 'conversation_relay', greeting: liveProfile().greeting, replies, interruptions, optOutDetected: optOut, modelTokens: tokens, errors };
}
