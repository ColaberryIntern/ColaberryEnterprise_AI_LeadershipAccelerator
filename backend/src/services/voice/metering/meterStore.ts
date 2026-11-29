/**
 * Writes what the CallMeter produces (voice_turns, voice_usage).
 *
 * - Idempotent: a turn is unique on (call_id, turn_index), a usage row on (call_id, provider, unit),
 *   both with ON CONFLICT DO NOTHING, so a replayed write changes nothing.
 * - The tenant comes from the call row itself (INSERT ... SELECT FROM voice_calls), so a write for an
 *   unknown call inserts nothing.
 * - Up to 3 attempts with exponential backoff (200 ms, 400 ms). After that the row is logged as
 *   voice_meter_record_lost (call id, kind, error class; never content) and dropped: losing a latency
 *   sample must never hold a call open. Never throws.
 * - measured = TRUE and unit_price_usd = NULL: these are provider-reported quantities with no price
 *   attached (no price without a dated official rate card, COST_MODEL.md).
 */
import { QueryTypes } from 'sequelize';
import { sequelize } from '../../../config/database';
import type { MeterSink, TurnRecord, UsageRecord } from './callMeter';

type Exec = (sql: string, replacements: Record<string, unknown>) => Promise<unknown>;
type Log = (line: Record<string, unknown>) => void;

const defaultExec: Exec = (sql, replacements) => sequelize.query(sql, { replacements, type: QueryTypes.INSERT });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export const TURN_SQL = `INSERT INTO voice_turns (tenant_id, call_id, turn_index, speaker, started_at, ended_at, first_audio_latency_ms, interrupted)
  SELECT c.tenant_id, c.id, :turnIndex, :speaker, :startedAt, :endedAt, :latency, :interrupted FROM voice_calls c WHERE c.id = :callId
  ON CONFLICT (call_id, turn_index) DO NOTHING`;

export const USAGE_SQL = `INSERT INTO voice_usage (tenant_id, call_id, provider, unit, quantity, measured)
  SELECT c.tenant_id, c.id, :provider, :unit, :quantity, TRUE FROM voice_calls c WHERE c.id = :callId
  ON CONFLICT (call_id, provider, unit) DO NOTHING`;

/** One write with bounded retry. Exported for tests. */
export async function writeWithRetry(kind: 'turn' | 'usage', callId: string, sql: string, replacements: Record<string, unknown>, log: Log,
  exec: Exec = defaultExec, attempts = 3, backoffMs = 200): Promise<boolean> {
  for (let i = 1; i <= attempts; i++) {
    try {
      await exec(sql, replacements);
      return true;
    } catch (e) {
      if (i === attempts) {
        log({ level: 'error', service: 'voice-studio', event: 'voice_meter_record_lost', outcome: 'failure', error_class: (e as { name?: string })?.name || 'DatabaseError', call_id: callId, kind });
        return false;
      }
      await sleep(backoffMs * 2 ** (i - 1));
    }
  }
  return false;
}

export const turnReplacements = (callId: string, t: TurnRecord): Record<string, unknown> => ({
  callId, turnIndex: t.turnIndex, speaker: t.speaker, startedAt: t.startedAt, endedAt: t.endedAt, latency: t.firstAudioLatencyMs, interrupted: t.interrupted,
});

export const usageReplacements = (callId: string, u: UsageRecord): Record<string, unknown> => ({ callId, provider: u.provider, unit: u.unit, quantity: u.quantity });

/** The production sink for one call. Writes are started, never awaited by the engine. */
export function meterSinkFor(callId: string, log: Log, exec: Exec = defaultExec): MeterSink {
  return {
    turn: (t) => { void writeWithRetry('turn', callId, TURN_SQL, turnReplacements(callId, t), log, exec); },
    usage: (rows) => { for (const u of rows) void writeWithRetry('usage', callId, USAGE_SQL, usageReplacements(callId, u), log, exec); },
  };
}
