import { CallMeter, type TurnRecord, type UsageRecord } from '../callMeter';

function meter(throwing = false) {
  let t = 1_000;
  const turns: TurnRecord[] = [];
  const usage: UsageRecord[][] = [];
  const errors: string[] = [];
  const m = new CallMeter(() => t, {
    turn: (r) => { if (throwing) throw Object.assign(new Error('x'), { name: 'DatabaseError' }); turns.push(r); },
    usage: (rows) => { usage.push(rows); },
  }, (c) => errors.push(c));
  return { m, turns, usage, errors, at: (ms: number) => { t = ms; } };
}

describe('turns', () => {
  it('caller and agent turns share one index in order; latency runs from the end of the caller turn to the first output', () => {
    const h = meter();
    h.at(1_000); h.m.callerTurn();
    h.at(1_640); h.m.agentOutput();
    h.at(1_700); h.m.agentOutput(); // later output in the same answer changes nothing
    h.at(3_000); h.m.agentDone();
    h.at(5_000); h.m.callerTurn(); // the next caller turn writes the finished agent turn first
    expect(h.turns.map((x) => [x.turnIndex, x.speaker, x.firstAudioLatencyMs, x.interrupted])).toEqual([[0, 'caller', null, false], [1, 'agent', 640, false], [2, 'caller', null, false]]);
    expect(h.turns[1].startedAt).toEqual(new Date(1_640));
    expect(h.turns[1].endedAt).toEqual(new Date(3_000));
  });

  it('a greeting has no caller turn before it, so its latency is null, not 0', () => {
    const h = meter();
    h.m.agentOutput(); h.m.agentDone(); h.m.close();
    expect(h.turns).toEqual([expect.objectContaining({ turnIndex: 0, speaker: 'agent', firstAudioLatencyMs: null })]);
  });

  it('an interruption after the model finished (the caller is still hearing it) still marks the turn', () => {
    const h = meter();
    h.m.callerTurn(); h.m.agentOutput();
    h.at(2_000); h.m.agentDone();
    h.at(2_500); h.m.interrupted();
    h.m.callerTurn();
    expect(h.turns[1]).toMatchObject({ speaker: 'agent', interrupted: true, endedAt: new Date(2_000) });
  });

  it('an interruption before the model finished ends the turn there', () => {
    const h = meter();
    h.m.callerTurn(); h.m.agentOutput();
    h.at(1_800); h.m.interrupted();
    h.at(9_000); h.m.close();
    expect(h.turns[1]).toMatchObject({ interrupted: true, endedAt: new Date(1_800) });
  });

  it('an interruption with no agent turn open is ignored', () => {
    const h = meter();
    h.m.interrupted(); h.m.agentDone(); h.m.close();
    expect(h.turns).toEqual([]);
  });

  it('output after a tool round, with no new caller turn, stays in the same agent turn', () => {
    const h = meter();
    h.at(1_000); h.m.callerTurn();
    h.at(1_200); h.m.agentOutput();
    h.at(2_000); h.m.agentOutput();
    h.m.close();
    expect(h.turns.filter((x) => x.speaker === 'agent')).toEqual([expect.objectContaining({ firstAudioLatencyMs: 200 })]);
  });

  it('a caller turn the agent never answered (the caller hung up) writes no agent turn', () => {
    const h = meter();
    h.at(1_000); h.m.callerTurn();
    h.at(1_500); h.m.agentOutput(); h.m.agentDone();
    h.at(3_000); h.m.callerTurn();
    h.at(4_000); h.m.close();
    expect(h.turns.map((x) => [x.speaker, x.firstAudioLatencyMs])).toEqual([['caller', null], ['agent', 500], ['caller', null]]);
  });
});

describe('usage', () => {
  it('totals per provider and unit, written once at close', () => {
    const h = meter();
    h.m.addUsage('openai', 'input_tokens', 300);
    h.m.addUsage('openai', 'input_tokens', 200);
    h.m.addUsage('openai', 'output_tokens', 40);
    h.m.close(); h.m.close();
    expect(h.usage).toEqual([[{ provider: 'openai', unit: 'input_tokens', quantity: 500 }, { provider: 'openai', unit: 'output_tokens', quantity: 40 }]]);
  });

  it.each([[0], [-3], [Number.NaN], [Number.POSITIVE_INFINITY], [undefined], [null]])('quantity %p is ignored', (q) => {
    const h = meter();
    h.m.addUsage('openai', 'input_tokens', q as number);
    h.m.close();
    expect(h.usage).toEqual([]);
  });

  it('nothing is recorded after close', () => {
    const h = meter();
    h.m.close();
    h.m.callerTurn(); h.m.agentOutput(); h.m.addUsage('openai', 'input_tokens', 5); h.m.close();
    expect(h.turns).toEqual([]);
    expect(h.usage).toEqual([]);
  });
});

it('a throwing sink is reported, never thrown into the call', () => {
  const h = meter(true);
  expect(() => { h.m.callerTurn(); h.m.agentOutput(); h.m.close(); }).not.toThrow();
  expect(h.errors).toEqual(['DatabaseError', 'DatabaseError']);
});
