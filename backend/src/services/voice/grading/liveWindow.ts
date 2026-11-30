/**
 * VS4.4: `voice:grade --live-window <hours>` grades only the direct-engine calls inside a production
 * observation window, per engine, against thresholds. The owner approved these thresholds as proposed
 * on 2026-11-29 (M3, DECISIONS.md); changing one is a new owner decision. Reads aggregates only
 * (counts, latencies, token totals): no number, transcript or content.
 */
import { QueryTypes, type Sequelize } from 'sequelize';
import { p95 } from './scoreRun';

export const LIVE_THRESHOLDS = { status: 'APPROVED by the owner 2026-11-29 (M3)', minCalls: 5, minAnsweredShare: 0.6, maxFailedShare: 0.05, maxP95FirstOutputMs: 1500, maxTokensPerAgentTurn: 3000 } as const;

export interface LiveRows {
  calls: Array<{ engine: string; state: string; carrier_answered: boolean | null; test_mode: boolean }>;
  turns: Array<{ engine: string; first_audio_latency_ms: number | null }>;
  usage: Array<{ engine: string; quantity: number; unit: string }>;
}

export interface LiveEngineGrade {
  engine: string; calls: number; answeredShare: number | null; failedShare: number | null; p95FirstOutputMs: number | null; tokensPerAgentTurn: number | null;
  checks: Array<{ name: string; passed: boolean | null }>; passed: boolean;
}

export async function loadLiveRows(s: Sequelize, hours: number, includeTest: boolean): Promise<LiveRows> {
  const r = { replacements: { hours, test: includeTest }, type: QueryTypes.SELECT as const };
  const scope = `c.engine IN ('conversation_relay','openai_realtime') AND c.created_at > NOW() - (:hours || ' hours')::interval AND (c.test_mode = FALSE OR :test)`;
  return {
    calls: await s.query<LiveRows['calls'][number]>(`SELECT c.engine, c.state, c.carrier_answered, c.test_mode FROM voice_calls c WHERE ${scope}`, r),
    turns: await s.query<LiveRows['turns'][number]>(`SELECT c.engine, t.first_audio_latency_ms FROM voice_turns t JOIN voice_calls c ON c.id = t.call_id WHERE ${scope} AND t.speaker = 'agent'`, r),
    usage: await s.query<LiveRows['usage'][number]>(`SELECT c.engine, u.quantity::float AS quantity, u.unit FROM voice_usage u JOIN voice_calls c ON c.id = u.call_id WHERE ${scope}`, r),
  };
}

export function gradeLive(rows: LiveRows): LiveEngineGrade[] {
  const T = LIVE_THRESHOLDS;
  return ['conversation_relay', 'openai_realtime'].map((engine) => {
    const calls = rows.calls.filter((c) => c.engine === engine);
    const ended = calls.filter((c) => ['completed', 'busy', 'no_answer', 'failed', 'canceled'].includes(c.state));
    const lat = rows.turns.filter((t) => t.engine === engine && t.first_audio_latency_ms !== null).map((t) => Number(t.first_audio_latency_ms));
    const agentTurns = rows.turns.filter((t) => t.engine === engine).length;
    const tok = rows.usage.filter((u) => u.engine === engine && !u.unit.includes('cached')).reduce((n, u) => n + Number(u.quantity), 0);
    const answeredShare = ended.length ? ended.filter((c) => c.carrier_answered).length / ended.length : null;
    const failedShare = ended.length ? ended.filter((c) => c.state === 'failed').length / ended.length : null;
    const p = p95(lat);
    const perTurn = agentTurns && tok ? tok / agentTurns : null;
    const cmp = (v: number | null, ok: (x: number) => boolean) => (v === null ? null : ok(v));
    const checks = [
      { name: `at least ${T.minCalls} calls in the window`, passed: calls.length >= T.minCalls },
      { name: `answered share >= ${T.minAnsweredShare}`, passed: cmp(answeredShare, (x) => x >= T.minAnsweredShare) },
      { name: `failed share <= ${T.maxFailedShare}`, passed: cmp(failedShare, (x) => x <= T.maxFailedShare) },
      { name: `p95 time to first output <= ${T.maxP95FirstOutputMs} ms`, passed: cmp(p, (x) => x <= T.maxP95FirstOutputMs) },
      { name: `model tokens per agent turn <= ${T.maxTokensPerAgentTurn}`, passed: cmp(perTurn, (x) => x <= T.maxTokensPerAgentTurn) },
    ];
    return { engine, calls: calls.length, answeredShare, failedShare, p95FirstOutputMs: p, tokensPerAgentTurn: perTurn === null ? null : Math.round(perTurn), checks, passed: checks.every((c) => c.passed === true) };
  });
}
