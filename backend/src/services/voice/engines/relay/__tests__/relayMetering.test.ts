import { RelayConnection, type RelayDeps } from '../../conversationRelayEngine';
import type { LlmTurnResult, VoiceLlm } from '../../claudeVoiceLlm';
import { ToolBroker, nextOpenSlotsTool } from '../../toolBroker';
import { TEST_PROFILE } from '../../voiceProfiles';
import { SessionWorker } from '../../../session/sessionWorker';
import { correlationKey, mintToken } from '../../../twilio/correlationToken';
import type { TurnRecord, UsageRecord } from '../../../metering/callMeter';

const ACCOUNT = 'AC' + 'c3'.repeat(16);
const SID = 'CA' + 'd4'.repeat(16);
const CALL = '1b1c2d3e-4f50-4617-8899-aabbccddeeff';
const T0 = Date.parse('2026-11-29T20:00:00Z');

/** Engine A records what the first live calls showed was missing (2026-11-29): its turns and its tokens. */
function harness(turnResults: LlmTurnResult[], over: Partial<RelayDeps> = {}) {
  let clock = T0;
  const turns: TurnRecord[] = [];
  const usage: UsageRecord[] = [];
  const meterCalls: string[] = [];
  const worker = new SessionWorker({ now: () => 0, log: () => undefined, reconcile: async () => undefined, recordTool: () => undefined });
  const llm: VoiceLlm = {
    async streamTurn({ onText }) {
      const r = turnResults.shift() ?? { ok: true, stopReason: 'end_turn', text: 'ok', toolCalls: [], assistantContent: [{ type: 'text', text: 'ok' }] };
      clock += 700; // the model's first token, 700 ms after the caller finished
      if (r.ok && r.text) onText(r.text);
      clock += 300;
      return r;
    },
  };
  const deps: RelayDeps = {
    worker, llm, profile: TEST_PROFILE,
    broker: () => new ToolBroker([nextOpenSlotsTool(async () => ({ timezone: 'America/Chicago', dates: [] }))]),
    accountSid: () => ACCOUNT,
    consumeSessionRef: async () => 'consumed',
    callMatches: async (_id, sid) => sid === SID,
    now: () => clock,
    log: () => undefined,
    meterSink: (id) => { meterCalls.push(id); return { turn: (t) => turns.push(t), usage: (rows) => usage.push(...rows) }; },
    ...over,
  };
  const conn = new RelayConnection({ send: () => undefined, close: () => undefined }, deps);
  const ref = mintToken(CALL, 'session', 120, T0, correlationKey());
  return {
    conn, turns, usage, meterCalls,
    setup: () => conn.onMessage(JSON.stringify({ type: 'setup', sessionId: 'VX1', callSid: SID, accountSid: ACCOUNT, direction: 'outbound-api', customParameters: { ref } })),
    prompt: (p: string) => conn.onMessage(JSON.stringify({ type: 'prompt', voicePrompt: p, lang: 'en-US', last: true })),
    interrupt: (heard: string) => conn.onMessage(JSON.stringify({ type: 'interrupt', utteranceUntilInterrupt: heard, durationUntilInterruptMs: 500 })),
  };
}

const said = (text: string, usage?: { inputTokens: number; outputTokens: number; cachedInputTokens?: number }): LlmTurnResult =>
  ({ ok: true, stopReason: 'end_turn', text, toolCalls: [], assistantContent: [{ type: 'text', text }], ...(usage ? { usage } : {}) });

describe('Engine A meter', () => {
  it('records each caller turn and each answer with its time to first word, in order, when the call ends', async () => {
    const h = harness([said('Colaberry runs the Accelerator.'), said('A teammate will follow up.')]);
    await h.setup();
    expect(h.meterCalls).toEqual([CALL]);
    await h.prompt('What do you do?');
    await h.prompt('How much is it?');
    h.conn.onClose();
    expect(h.turns.map((t) => [t.turnIndex, t.speaker, t.firstAudioLatencyMs, t.interrupted])).toEqual([
      [0, 'caller', null, false], [1, 'agent', 700, false], [2, 'caller', null, false], [3, 'agent', 700, false],
    ]);
  });

  it('a barge-in marks the answer the caller was hearing', async () => {
    const h = harness([said('Colaberry runs a long program about many things.')]);
    await h.setup();
    await h.prompt('What do you do?');
    await h.interrupt('Colaberry runs');
    h.conn.onClose();
    expect(h.turns[1]).toMatchObject({ speaker: 'agent', interrupted: true });
  });

  it('token usage from every model request in the call is totalled under the configured provider', async () => {
    const h = harness([said('One.', { inputTokens: 500, outputTokens: 20, cachedInputTokens: 0 }), said('Two.', { inputTokens: 650, outputTokens: 30, cachedInputTokens: 512 })], { llmProvider: 'openai' });
    await h.setup();
    await h.prompt('a'); await h.prompt('b');
    h.conn.onClose();
    expect(h.usage).toEqual([
      { provider: 'openai', unit: 'input_tokens', quantity: 1150 },
      { provider: 'openai', unit: 'output_tokens', quantity: 50 },
      { provider: 'openai', unit: 'cached_input_tokens', quantity: 512 },
    ]);
  });

  it('a failed model request has no usage and does not stop the meter', async () => {
    const h = harness([{ ok: false, errorClass: 'RateLimitError', aborted: false }]);
    await h.setup();
    await h.prompt('a');
    h.conn.onClose();
    expect(h.usage).toEqual([]);
    expect(h.turns.map((t) => t.speaker)).toEqual(['caller', 'agent']); // the apology was still spoken
  });

  it('without a meter sink (tests, the load harness) the engine runs as before', async () => {
    const h = harness([said('ok')], { meterSink: undefined });
    await h.setup();
    await h.prompt('a');
    expect(() => h.conn.onClose()).not.toThrow();
    expect(h.turns).toEqual([]);
  });
});
