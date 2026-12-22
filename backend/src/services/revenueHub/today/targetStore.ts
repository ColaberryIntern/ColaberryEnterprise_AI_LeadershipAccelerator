/**
 * RV2.4: the monthly net-cash target on Today, one key in the existing admin settings store
 * (system_settings). M0 Q4 default A: owner and admin edit it, net settled cash, empty until set,
 * so the card says "Set a target".
 *
 * The value is whole dollars, 0 to 100,000,000, or null to clear. Anything else is rejected at the
 * route with 400 (TargetInput). It is ALWAYS stored as `{ dollars: number | null }`: the column is
 * JSONB NOT NULL, so a bare null cannot be written, and a cleared target is `{ dollars: null }`.
 * A stored value that no longer parses reads as "not set", never as a guess, and is logged.
 *
 * Failure modes: the settings store is unreachable, so a read throws (the cash card still loads and
 * says the target is unavailable) and a write throws (the route answers 500). setSetting is a find,
 * then an update or create, then a ledger event; if the event fails after the write, the target may
 * have changed, so the route says to reload rather than claim nothing changed. A retry writes the
 * same value, so the end state is the same either way.
 */
import { z } from 'zod';
import { getSetting, setSetting } from '../../settingsService';

export const TARGET_SETTING_KEY = 'revenue_hub_monthly_net_cash_target';
export const TARGET_MAX_DOLLARS = 100_000_000;

const dollars = z.number().int().min(0).max(TARGET_MAX_DOLLARS);

/** The PUT body. `dollars: null` clears the target. Strings, fractions, negatives and extra keys are 400. */
export const TargetInput = z.object({ dollars: dollars.nullable() }).strict();
export type TargetInput = z.infer<typeof TargetInput>;

const Stored = z.object({ dollars: dollars.nullable() }).strict();

/** What is written to system_settings.value: never a bare null (the column is NOT NULL). */
export const storedValue = (value: number | null): { dollars: number | null } => ({ dollars: value });

export async function readTarget(log: (event: string, ctx: Record<string, unknown>) => void = () => undefined): Promise<number | null> {
  const raw = await getSetting(TARGET_SETTING_KEY);
  if (raw === null || raw === undefined) return null;
  const parsed = Stored.safeParse(raw);
  if (!parsed.success) {
    log('revenue_hub_target_unreadable', { error_class: 'ContractViolation', key: TARGET_SETTING_KEY });
    return null;
  }
  return parsed.data.dollars;
}

const uuid = z.string().uuid();

/** Saves the target; `editorId` is recorded only when it is a real admin id (the column is a UUID). */
export async function saveTarget(value: number | null, editorId?: string): Promise<void> {
  await setSetting(TARGET_SETTING_KEY, storedValue(value), uuid.safeParse(editorId).success ? editorId : undefined);
}
