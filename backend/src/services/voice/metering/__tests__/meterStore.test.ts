jest.mock('../../../../config/database', () => ({ sequelize: { query: jest.fn() } }));
import { meterSinkFor, TURN_SQL, USAGE_SQL, writeWithRetry } from '../meterStore';

const CALL = '0b1c2d3e-4f50-4617-8899-aabbccddeeff';
const flush = () => new Promise((r) => setImmediate(r));

describe('writeWithRetry', () => {
  it('a brief database blip is retried, then the write lands', async () => {
    let n = 0;
    const exec = jest.fn(async () => { if (++n < 3) throw Object.assign(new Error('x'), { name: 'SequelizeConnectionError' }); });
    const logs: Record<string, unknown>[] = [];
    expect(await writeWithRetry('turn', CALL, TURN_SQL, {}, (l) => logs.push(l), exec, 3, 0)).toBe(true);
    expect(exec).toHaveBeenCalledTimes(3);
    expect(logs).toEqual([]);
  });

  it('after 3 failures the row is logged as lost (call id, kind, class; no content) and nothing throws', async () => {
    const exec = jest.fn(async () => { throw Object.assign(new Error('secret detail'), { name: 'SequelizeConnectionError' }); });
    const logs: Record<string, unknown>[] = [];
    expect(await writeWithRetry('usage', CALL, USAGE_SQL, { quantity: 1 }, (l) => logs.push(l), exec, 3, 0)).toBe(false);
    expect(exec).toHaveBeenCalledTimes(3);
    expect(logs).toEqual([expect.objectContaining({ event: 'voice_meter_record_lost', error_class: 'SequelizeConnectionError', call_id: CALL, kind: 'usage' })]);
    expect(JSON.stringify(logs)).not.toContain('secret detail');
  });
});

describe('the SQL is idempotent and scoped to a real call', () => {
  it.each([['turn', TURN_SQL, 'ON CONFLICT (call_id, turn_index) DO NOTHING'], ['usage', USAGE_SQL, 'ON CONFLICT (call_id, provider, unit) DO NOTHING']])('%s', (_k, sql, conflict) => {
    expect(sql).toContain(conflict);
    expect(sql).toContain('FROM voice_calls c WHERE c.id = :callId'); // the tenant comes from the call; an unknown call inserts nothing
  });
  it('usage is marked measured with no price', () => {
    expect(USAGE_SQL).toMatch(/measured\)\s+SELECT[^]*TRUE/);
    expect(USAGE_SQL).not.toContain('unit_price_usd');
  });
});

it('the sink writes each turn and each usage row with its replacements', async () => {
  const exec = jest.fn(async () => undefined);
  const sink = meterSinkFor(CALL, () => undefined, exec);
  sink.turn({ turnIndex: 1, speaker: 'agent', startedAt: new Date(1), endedAt: new Date(2), firstAudioLatencyMs: 640, interrupted: true });
  sink.usage([{ provider: 'openai', unit: 'input_tokens', quantity: 500 }, { provider: 'openai', unit: 'output_tokens', quantity: 40 }]);
  await flush();
  expect(exec.mock.calls.map((c) => (c as unknown[])[1])).toEqual([
    { callId: CALL, turnIndex: 1, speaker: 'agent', startedAt: new Date(1), endedAt: new Date(2), latency: 640, interrupted: true },
    { callId: CALL, provider: 'openai', unit: 'input_tokens', quantity: 500 },
    { callId: CALL, provider: 'openai', unit: 'output_tokens', quantity: 40 },
  ]);
});
