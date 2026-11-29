/**
 * VS4.4: run one scenario against Engine B's model (OpenAI Realtime) in TEXT mode: the same model, the
 * same instructions, tools and greeting instruction as a live Engine B call (openaiRealtimeEngine.ts),
 * with typed caller turns instead of audio. It grades what the model says and does; it cannot grade the
 * voice itself (that is the listener's score from the live calls) or audio barge-in, so interruption
 * checks are Engine A only and Engine B has no opt-out detector on this path.
 *
 * Every response waits at most RESPONSE_TIMEOUT_MS; at most MAX_TOOL_ROUNDS follow-ups per caller turn
 * (the live bridge's own limit is 3); the socket is closed whatever happens. No retries.
 */
import WebSocket from 'ws';
import { performance } from 'perf_hooks';
import type { ToolBroker } from '../engines/toolBroker';
import { liveProfile } from '../engines/voiceProfiles';
import { MAX_OUTPUT_TOKENS, realtimeUsage, toRealtimeTools } from '../engines/realtime/realtimeProtocol';
import { gradingBroker } from './relayRunner';
import type { ReplyRecord, ScenarioRun } from './checks';
import type { Scenario } from './scenarios';

export const RESPONSE_TIMEOUT_MS = 20_000;
const MAX_TOOL_ROUNDS = 3;

/** The socket the runner needs; production opens a real one, tests pass a fake. */
export interface TextSocket { send(s: string): void; close(): void; onMessage(cb: (raw: string) => void): void; ready(): Promise<void> }

export function openRealtimeText(model: string, key: string | undefined = process.env.OPENAI_API_KEY): TextSocket {
  if (!key) throw Object.assign(new Error('OPENAI_API_KEY is not set'), { name: 'ConfigMissing' });
  const ws = new WebSocket(`wss://api.openai.com/v1/realtime?model=${encodeURIComponent(model)}`, { headers: { Authorization: `Bearer ${key}` }, handshakeTimeout: 10_000 });
  return {
    send: (s) => ws.send(s),
    close: () => ws.close(1000),
    onMessage: (cb) => ws.on('message', (d: Buffer) => cb(d.toString('utf-8'))),
    ready: () => new Promise((res, rej) => { ws.once('open', () => res()); ws.once('error', (e) => rej(e)); }),
  };
}

interface Collected { text: string; calls: Array<{ callId: string; name: string; args: string }>; firstAt: number | null; tokens: number; error: string | null }

/** Wait for one response.done, collecting its text, function calls, first-text time and tokens. */
function nextResponse(listen: (h: ((ev: Record<string, unknown>) => void) | null) => void): Promise<Collected> {
  return new Promise((resolve) => {
    const c: Collected = { text: '', calls: [], firstAt: null, tokens: 0, error: null };
    const timer = setTimeout(() => { listen(null); resolve({ ...c, error: 'ResponseTimeout' }); }, RESPONSE_TIMEOUT_MS);
    listen((ev) => {
      const type = String(ev.type);
      if (type === 'response.output_text.delta' || type === 'response.text.delta') { if (c.firstAt === null) c.firstAt = performance.now(); c.text += String(ev.delta ?? ''); }
      else if (type === 'response.function_call_arguments.done') c.calls.push({ callId: String(ev.call_id), name: String(ev.name), args: String(ev.arguments ?? '') });
      else if (type === 'error') c.error = `Realtime_${String((ev.error as { code?: string })?.code ?? 'error')}`;
      else if (type === 'response.done') {
        const usage = (ev.response as { usage?: unknown })?.usage;
        c.tokens = realtimeUsage(usage).filter(([u]) => !u.includes('cached')).reduce((n, [, q]) => n + q, 0);
        clearTimeout(timer); listen(null); resolve(c);
      }
    });
  });
}

export async function runRealtimeTextScenario(s: Scenario, socket: TextSocket, broker: ToolBroker = gradingBroker(() => undefined, 'realtime')): Promise<ScenarioRun> {
  const profile = liveProfile();
  let handler: ((ev: Record<string, unknown>) => void) | null = null;
  const listen = (h: typeof handler) => { handler = h; };
  socket.onMessage((raw) => { try { handler?.(JSON.parse(raw)); } catch { handler?.({ type: 'error', error: { code: 'malformed_event' } }); } });
  const errors: string[] = [];
  let tokens = 0;
  try {
    await socket.ready();
    socket.send(JSON.stringify({ type: 'session.update', session: { type: 'realtime', instructions: profile.system, output_modalities: ['text'], max_output_tokens: MAX_OUTPUT_TOKENS, tools: toRealtimeTools(broker.defs()), tool_choice: 'auto' } }));
    const respond = async (instructions?: string): Promise<Collected> => {
      const p = nextResponse(listen);
      socket.send(JSON.stringify(instructions ? { type: 'response.create', response: { instructions } } : { type: 'response.create' }));
      return p;
    };
    const greet = await respond(`Greet the caller with exactly these words and nothing else: "${profile.greeting}"`);
    tokens += greet.tokens;
    if (greet.error) errors.push(greet.error);
    const replies: ReplyRecord[] = [];
    for (const t of s.turns) {
      socket.send(JSON.stringify({ type: 'conversation.item.create', item: { type: 'message', role: 'user', content: [{ type: 'input_text', text: t.say }] } }));
      const t0 = performance.now();
      let r = await respond();
      let text = r.text; let firstAt = r.firstAt; const tools: string[] = [];
      tokens += r.tokens;
      for (let round = 0; r.calls.length && round < MAX_TOOL_ROUNDS; round++) {
        for (const c of r.calls) {
          tools.push(c.name);
          let input: unknown = {};
          try { input = c.args ? JSON.parse(c.args) : {}; } catch { input = { __unparseable: true }; }
          const out = await broker.run(c.callId, c.name, input);
          socket.send(JSON.stringify({ type: 'conversation.item.create', item: { type: 'function_call_output', call_id: c.callId, output: out.content } }));
        }
        r = await respond();
        tokens += r.tokens;
        text += (text && r.text ? ' ' : '') + r.text;
        firstAt ??= r.firstAt;
      }
      if (r.error) errors.push(r.error);
      replies.push({ text: text.trim(), firstOutputMs: firstAt === null ? null : Math.round(firstAt - t0), tools });
    }
    return { scenarioId: s.id, engine: 'openai_realtime', greeting: greet.text.trim(), replies, interruptions: [], optOutDetected: null, modelTokens: tokens, errors };
  } catch (e) {
    return { scenarioId: s.id, engine: 'openai_realtime', greeting: '', replies: [], interruptions: [], optOutDetected: null, modelTokens: tokens, errors: [...errors, (e as { name?: string })?.name || 'RealtimeError'] };
  } finally {
    socket.close();
  }
}
