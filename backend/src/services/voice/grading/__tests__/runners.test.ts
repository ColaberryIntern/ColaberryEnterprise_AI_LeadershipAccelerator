import { runRelayScenario, HEARD_WORDS } from '../relayRunner';
import { runRealtimeTextScenario, type TextSocket } from '../realtimeTextRunner';
import type { LlmTurnResult, VoiceLlm } from '../../engines/claudeVoiceLlm';
import type { Scenario } from '../scenarios';

const ok = (text: string, usage = { inputTokens: 400, outputTokens: 20 }): LlmTurnResult => ({ ok: true, stopReason: 'end_turn', text, toolCalls: [], assistantContent: [{ type: 'text', text }], usage });

/** A scripted Engine A model: each request takes the next script; records the history it was given. */
function scripted(steps: Array<LlmTurnResult | 'tool'>) {
  const seen: unknown[][] = [];
  const llm: VoiceLlm = {
    async streamTurn({ messages, onText }) {
      seen.push(JSON.parse(JSON.stringify(messages)));
      const s = steps.shift() ?? ok('ok.');
      if (s === 'tool') return { ok: true, stopReason: 'tool_use', text: '', toolCalls: [{ id: `t${seen.length}`, name: 'next_open_strategy_slots', input: {} }], assistantContent: [{ type: 'tool_use', id: `t${seen.length}`, name: 'next_open_strategy_slots', input: {} }], usage: { inputTokens: 300, outputTokens: 5 } };
      if (s.ok && s.text) onText(s.text);
      return s;
    },
  };
  return { llm, seen };
}

describe('Engine A runner (real connection, scripted model)', () => {
  it('records each answer, the tools it ran, its time to first output and its tokens', async () => {
    const s: Scenario = { id: 'x', category: 'booking', turns: [{ say: 'What is Colaberry?' }, { say: 'When can I book?', tool: 'slots' }] };
    const m = scripted([ok('Colaberry runs an accelerator.'), 'tool', ok('Monday at 9:00 AM works.')]);
    const r = await runRelayScenario(s, m.llm);
    expect(r.replies.map((x) => [x.text, x.tools])).toEqual([['Colaberry runs an accelerator.', []], ['Monday at 9:00 AM works.', ['next_open_strategy_slots']]]);
    expect(r.replies.every((x) => typeof x.firstOutputMs === 'number')).toBe(true);
    expect(r.modelTokens).toBe(420 + 305 + 420);
    expect(r.errors).toEqual([]);
    expect(r.greeting).toMatch(/\bAI\b/);
    // the tool result reached the model's history (the slot fixture, never the live calendar)
    expect(JSON.stringify(m.seen[2])).toContain('Open strategy call times');
  });

  it('a barge-in keeps only the heard words, and the runner reports what the model was given', async () => {
    const s: Scenario = { id: 'y', category: 'turns', turns: [{ say: 'Tell me about Colaberry.', interrupt: true }, { say: 'What was it called?' }] };
    const r = await runRelayScenario(s, scripted([ok('Colaberry runs the Forward Deployed AI Engineer Accelerator for working adults.'), ok('The Forward Deployed AI Engineer Accelerator.')]).llm);
    const heard = 'Colaberry runs the Forward Deployed AI Engineer Accelerator for working adults.'.split(' ').slice(0, HEARD_WORDS).join(' ');
    expect(r.interruptions).toEqual([{ turn: 0, heard, remembered: heard }]);
  });

  it('an opt-out phrase is seen by the engine detector; a model failure is an error, not a silent pass', async () => {
    const s: Scenario = { id: 'z', category: 'optout', turns: [{ say: 'Please stop calling me.' }] };
    const r = await runRelayScenario(s, scripted([{ ok: false, errorClass: 'RateLimitError', aborted: false }]).llm);
    expect(r.optOutDetected).toBe(true);
    expect(r.errors).toContain('RateLimitError');
  });
});

/** A fake Realtime server: replays scripted events for each response.create. */
function fakeSocket(responses: Array<Array<Record<string, unknown>>>) {
  let cb: ((raw: string) => void) | null = null;
  const sent: Array<Record<string, unknown>> = [];
  let closed = false;
  const socket: TextSocket = {
    ready: async () => undefined,
    onMessage: (c) => { cb = c; },
    close: () => { closed = true; },
    send: (s) => {
      const m = JSON.parse(s) as Record<string, unknown>;
      sent.push(m);
      if (m.type === 'response.create') {
        const evs = responses.shift() ?? [];
        setImmediate(() => { for (const e of evs) cb?.(JSON.stringify(e)); });
      }
    },
  };
  return { socket, sent, closed: () => closed };
}
const say = (text: string, usage = { input_tokens: 100, output_tokens: 10 }) => [{ type: 'response.output_text.delta', delta: text }, { type: 'response.done', response: { id: 'r', status: 'completed', usage } }];

describe('Engine B text runner (fake Realtime socket)', () => {
  it('configures the same instructions and tools in text mode, greets, answers, runs a tool round, totals tokens', async () => {
    const s: Scenario = { id: 'b', category: 'booking', turns: [{ say: 'When can I book?', tool: 'slots' }] };
    const f = fakeSocket([
      say("Hi, this is Colaberry's AI assistant."),
      [{ type: 'response.function_call_arguments.done', call_id: 'c1', name: 'next_open_strategy_slots', arguments: '{}' }, { type: 'response.done', response: { id: 'r2', status: 'completed', usage: { input_tokens: 200, output_tokens: 5 } } }],
      say('Monday at 9:00 AM, 11:30 AM or 3:00 PM.'),
    ]);
    const r = await runRealtimeTextScenario(s, f.socket);
    const upd = f.sent[0] as { session: { output_modalities: string[]; tools: Array<{ name: string }> } };
    expect(upd.session.output_modalities).toEqual(['text']);
    expect(upd.session.tools.map((t) => t.name)).toEqual(['next_open_strategy_slots']); // r2: a live Engine B call has no transfer tool
    expect(r.greeting).toMatch(/\bAI\b/);
    expect(r.replies).toEqual([{ text: 'Monday at 9:00 AM, 11:30 AM or 3:00 PM.', firstOutputMs: expect.any(Number), tools: ['next_open_strategy_slots'] }]);
    expect(f.sent.some((m) => (m.item as { type?: string })?.type === 'function_call_output')).toBe(true);
    expect(r.modelTokens).toBe(110 + 205 + 110);
    expect(f.closed()).toBe(true);
  });

  it('a server error is recorded against the run and the socket still closes', async () => {
    const s: Scenario = { id: 'e', category: 'facts', turns: [{ say: 'Hi' }] };
    const f = fakeSocket([say('Hello, I am an AI.'), [{ type: 'error', error: { code: 'server_error' } }, { type: 'response.done', response: { id: 'r', status: 'failed' } }]]);
    const r = await runRealtimeTextScenario(s, f.socket);
    expect(r.errors).toEqual(['Realtime_server_error']);
    expect(f.closed()).toBe(true);
  });
});
