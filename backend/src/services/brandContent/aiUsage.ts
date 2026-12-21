/**
 * aiUsage - what the Brand Content Engine spent on AI today, per brand, and whether the
 * program's daily cap (brand_content_programs.daily_ai_cap_usd, default $5) is reached.
 *
 * One cap per brand per CENTRAL day, shared by every kind ('draft', which includes the talent review, and 'transcribe'), because the
 * program states one number. Rows live in brand_ai_usage, unique on (brand_id, usage_date, kind).
 *
 * WHY RAW SQL FOR THE WRITE. The increment must be atomic: two transcriptions finishing together
 * must both count. `INSERT ... ON CONFLICT DO UPDATE SET cost_usd = cost_usd + :cost` does that in
 * one statement; a Sequelize findOrCreate + increment would race. The read uses the model.
 *
 * FAILURE. A failed usage READ is treated as "at the cap" (fail closed: no AI spend we cannot
 * count). A failed usage WRITE is logged with error_class UsageWriteFailed and does not undo the
 * work already paid for; the next read simply under-counts by that call.
 */
import { BrandAiUsage } from '../../models/brandContentModels';
import { sequelize } from '../../config/database';
import { centralDateKey } from '../centralDate';
import type { BRAND_AI_USAGE_KINDS } from '../../db/ensureBrandContentSchema';

/** The table's CHECK is built from the same list (ensureBrandContentSchema.ts). */
export type UsageKind = (typeof BRAND_AI_USAGE_KINDS)[number];

/** whisper-1 list price, USD per audio minute. Used to estimate a transcription's cost. */
export const TRANSCRIBE_USD_PER_MINUTE = 0.006;

export interface UsageStore {
  /** Total USD spent by the brand on `day` (YYYY-MM-DD, Central), all kinds. */
  spentOn(brandId: string, day: string): Promise<number>;
  /** Adds one call of `costUsd` to (brand, day, kind). Atomic. */
  add(brandId: string, day: string, kind: UsageKind, costUsd: number): Promise<void>;
}

export const sequelizeUsageStore: UsageStore = {
  async spentOn(brandId, day) {
    const rows = await BrandAiUsage.findAll({ where: { brand_id: brandId, usage_date: day }, attributes: ['cost_usd'] });
    return rows.reduce((sum, r) => sum + Number(r.cost_usd), 0);
  },
  async add(brandId, day, kind, costUsd) {
    await sequelize.query(
      `INSERT INTO brand_ai_usage (id, brand_id, usage_date, kind, cost_usd, calls, updated_at)
       VALUES (gen_random_uuid(), :brandId, :day, :kind, :cost, 1, NOW())
       ON CONFLICT (brand_id, usage_date, kind)
       DO UPDATE SET cost_usd = brand_ai_usage.cost_usd + EXCLUDED.cost_usd, calls = brand_ai_usage.calls + 1, updated_at = NOW()`,
      { replacements: { brandId, day, kind, cost: costUsd } },
    );
  },
};

export interface CapStatus { readonly day: string; readonly spentUsd: number; readonly capUsd: number; readonly reached: boolean }

/** Fail closed: if usage cannot be read, the cap counts as reached. */
export async function capStatus(store: UsageStore, brandId: string, capUsd: number, now: Date): Promise<CapStatus> {
  const day = centralDateKey(now.getTime());
  let spent: number;
  try {
    spent = await store.spentOn(brandId, day);
  } catch (err) {
    log('warn', 'brand_ai_usage_read_failed', { brand_id: brandId, day }, 'UsageReadFailed', err);
    return { day, spentUsd: Number.NaN, capUsd, reached: true };
  }
  return { day, spentUsd: spent, capUsd, reached: !(capUsd > 0) || spent >= capUsd };
}

/** Records spend; never throws (the work is already done and paid for). */
export async function recordUsage(store: UsageStore, brandId: string, kind: UsageKind, costUsd: number, now: Date): Promise<void> {
  const day = centralDateKey(now.getTime());
  try {
    await store.add(brandId, day, kind, Math.max(0, Math.round(costUsd * 10_000) / 10_000));
  } catch (err) {
    log('error', 'brand_ai_usage_write_failed', { brand_id: brandId, day, kind, cost_usd: costUsd }, 'UsageWriteFailed', err);
  }
}

/** Estimated whisper-1 cost for `seconds` of audio, rounded up to the started second. */
export const transcribeCostUsd = (seconds: number): number => (Math.max(0, Math.ceil(seconds)) / 60) * TRANSCRIBE_USD_PER_MINUTE;

function log(level: 'warn' | 'error', event: string, context: Record<string, unknown>, errorClass: string, err: unknown): void {
  console.log(JSON.stringify({
    timestamp: new Date().toISOString(), level, service: 'brand_content', event, outcome: 'failure', error_class: errorClass,
    context: { ...context, message: err instanceof Error ? err.message : String(err) },
  }));
}
