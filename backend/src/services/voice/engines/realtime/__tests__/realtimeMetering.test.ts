import { RealtimeBridge, REALTIME_USAGE_PROVIDER, type ModelHandlers, type RealtimeDeps } from '../openaiRealtimeEngine';
import { parseRealtimeEvent, realtimeUsage } from '../realtimeProtocol';
import { ToolBroker, nextOpenSlotsTool } from '../../toolBroker';
import { TEST_PROFILE } from '../../voiceProfiles';
import { SessionWorker } from '../../../session/sessionWorker';
import { correlationKey, mintToken } from '../../../twilio/correlationToken';
import { mulawSilenceBase64 } from '../mulaw';
import type { TurnRecord, UsageRecord } from '../../../metering/callMeter';

const ACCOUNT = 'AC' + 'e5'.repeat(16);
const SID = 'CA' + 'f6'.repeat(16);
const CALL = '2b1c2d3e-4f50-4617-8899-aabbccddeeff';
const T0 = Date.parse('2026-11-29T20:00:00Z');
const chunk = mulawSilenceBase64(20);
const USAGE = { input_tokens: 900, output_tokens: 400, input_token_details: { text_tokens: 700, audio_tokens: 200, cached_tokens: 640 }, output_token_details: { text_tokens: 60, audio_tokens: 340 } };

function harness() {
  let clock = T0;
  let handlers: ModelHandlers | null = null;
  const turns: TurnRecord[] = [];
  const usage: UsageRecord[] = [];
  const logs: Record<string, unknown>[] = [];
  const worker = new SessionWorker({ now: () => 0, log: () => undefined, reconcile: async () => undefined, recordTool: () => undefined });
  const deps: RealtimeDeps = {
    worker, profile: TEST_PROFILE,
    broker: () => new ToolBroker([nextOpenSlotsTool(async () => ({ timezone: 'America/Chicago', dates: [] }))]),
    accountSid: () => ACCOUNT,
    consumeSessionRef: async () => 'consumed',
    callMatches: async (_id, sid) => sid === SID,
    connectModel: (h) => { handlers = h; return { send: () => undefined, close: () => undefined }; },
    now: () => clock,
    log: (l) => logs.push(l),
    meterSink: () => ({ turn: (t) => turns.push(t), usage: (rows) => usage.push(...rows) }),
  };
  const bridge = new RealtimeBridge({ send: () => undefined, close: () => undefined }, deps);
  const ref = mintToken(CALL, 'session', 120, T0, correlationKey());
  const tw = (m: Record<string, unknown>) => bridge.onTwilio(JSON.stringify(m));
  const ev = async (e: Record<string, unknown>) => { handlers!.onMessage(JSON.stringify(e)); await new Promise((r) => setImmediate(r)); };
  const greet = async () => {
    await tw({ event: 'start', streamSid: 'MZ1', start: { streamSid: 'MZ1', callSid: SID, accountSid: ACCOUNT, customParameters: { ref }, mediaFormat: { encoding: 'audio/x-mulaw', sampleRate: 8000, channels: 1 } } });
    await ev({ type: 'session.updated' });
    await ev({ type: 'response.created', response: { id: 'r_greet' } });
    await ev({ type: 'response.output_audio.delta', response_id: 'r_greet', item_id: 'i_greet', delta: chunk });
    await tw({ event: 'mark', mark: { name: 'i_greet|20' } });
    await ev({ type: 'response.done', response: { id: 'r_greet', status: 'completed', usage: USAGE } });
  };
  return { bridge, turns, usage, logs, tw, ev, greet, advance: (ms: number) => { clock += ms; } };
}

describe('Engine B meter', () => {
  it('greeting, caller turn and answer are recorded; latency runs from the end of the caller speech to the first audio', async () => {
    const h = harness();
    await h.greet();
    await h.ev({ type: 'input_audio_buffer.speech_started' });
    h.advance(1_200);
    await h.ev({ type: 'input_audio_buffer.speech_stopped' });
    await h.ev({ type: 'response.created', response: { id: 'r1' } });
    h.advance(850);
    await h.ev({ type: 'response.output_audio.delta', response_id: 'r1', item_id: 'i1', delta: chunk });
    await h.ev({ type: 'response.done', response: { id: 'r1', status: 'completed', usage: USAGE } });
    await h.tw({ event: 'stop' });
    expect(h.turns.map((t) => [t.turnIndex, t.speaker, t.firstAudioLatencyMs, t.interrupted])).toEqual([
      [0, 'agent', null, false], [1, 'caller', null, false], [2, 'agent', 850, false],
    ]);
  });

  it('a barge-in while the answer is audible marks that answer', async () => {
    const h = harness();
    await h.greet();
    await h.ev({ type: 'input_audio_buffer.speech_stopped' });
    await h.ev({ type: 'response.created', response: { id: 'r1' } });
    for (let i = 0; i < 5; i++) await h.ev({ type: 'response.output_audio.delta', response_id: 'r1', item_id: 'i1', delta: chunk }); // eslint-disable-line no-await-in-loop
    await h.ev({ type: 'input_audio_buffer.speech_started' }); // nothing has played yet: audible
    await h.ev({ type: 'input_audio_buffer.speech_stopped' });
    await h.tw({ event: 'stop' });
    expect(h.turns.filter((t) => t.speaker === 'agent').map((t) => t.interrupted)).toEqual([false, true]);
  });

  it('usage from every response.done, the greeting included, is totalled by text and audio, once', async () => {
    const h = harness();
    await h.greet();
    await h.ev({ type: 'response.done', response: { id: 'r_other', status: 'cancelled', usage: USAGE } }); // a canceled answer is billed too
    await h.tw({ event: 'stop' });
    await h.tw({ event: 'stop' });
    expect(h.usage).toEqual([
      { provider: REALTIME_USAGE_PROVIDER, unit: 'input_text_tokens', quantity: 1400 },
      { provider: REALTIME_USAGE_PROVIDER, unit: 'input_audio_tokens', quantity: 400 },
      { provider: REALTIME_USAGE_PROVIDER, unit: 'input_cached_tokens', quantity: 1280 },
      { provider: REALTIME_USAGE_PROVIDER, unit: 'output_text_tokens', quantity: 120 },
      { provider: REALTIME_USAGE_PROVIDER, unit: 'output_audio_tokens', quantity: 680 },
    ]);
  });

  it('our cancel arriving after the server already canceled is expected, not a warning (LIVE-02)', async () => {
    const h = harness();
    await h.greet();
    await h.ev({ type: 'error', error: { type: 'invalid_request_error', code: 'response_cancel_not_active' } });
    await h.ev({ type: 'error', error: { type: 'server_error', code: 'something_else' } });
    expect(h.logs.filter((l) => l.event === 'voice_realtime_cancel_already_done')).toEqual([expect.objectContaining({ level: 'info' })]);
    expect(h.logs.filter((l) => l.event === 'voice_realtime_error')).toEqual([expect.objectContaining({ level: 'warn', code: 'something_else' })]);
  });
});

describe('realtimeUsage', () => {
  it('falls back to the totals when the split is not reported', () => {
    expect(realtimeUsage({ input_tokens: 10, output_tokens: 4 })).toEqual([['input_tokens', 10], ['output_tokens', 4]]);
  });
  it.each([[undefined], [null], ['x'], [{ input_tokens: 'ten' }], [{ input_tokens: -1 }]])('unreadable usage %p is [] and never an error', (u) => {
    expect(realtimeUsage(u)).toEqual([]);
  });
  it('a response.done with a usage shape we did not expect still parses, so the answer still ends', () => {
    const p = parseRealtimeEvent(JSON.stringify({ type: 'response.done', response: { id: 'r', status: 'completed', usage: 'weird' } }));
    expect(p).toMatchObject({ ok: true, ev: { type: 'response.done' } });
  });
  it('speech_stopped is a handled event', () => {
    expect(parseRealtimeEvent(JSON.stringify({ type: 'input_audio_buffer.speech_stopped', audio_end_ms: 900 }))).toMatchObject({ ok: true, ev: { type: 'input_audio_buffer.speech_stopped' } });
  });
});
