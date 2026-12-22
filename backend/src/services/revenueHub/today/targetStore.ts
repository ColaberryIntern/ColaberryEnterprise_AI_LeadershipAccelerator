/**
 * RV2.4: the monthly net-cash target on Today, one key in the existing admin settings store
 * (system_settings). M0 Q4 default A: owner and admin edit it, net settled cash, empty until set,
 * so the card says "Set a target".
 *
 * The value is whole dollars, 0 to 100,000,000, or null to clear. Anything else is rejected at the
 * route with 400 (TargetInput). A stored value that no longer parses reads as "not set", never as a
 * guess, and is logged so it can be fixed.
 *
 * Failure modes: the settings store is unreachable, so a read throws (the route answers 500 and
 * the card says Unavailable) and a write throws (500, nothing changed; setSetting is one upsert,
 * so a retry is safe). Writing the same value twice leaves the same end state.
 */
import { z } from 'zod';
import { getSetting, setSetting } from '../../settingsService';

export const TARGET_SETTING_KEY = 'revenue_hub_monthly_net_cash_target';
export const TARGET_MAX_DOLLARS = 100_000_000;

const dollars = z.number().int().min(0).max(TARGET_MAX_DOLLARS);

/** The PUT body. `dollars: null` clears the target. Strings, fractions, negatives and extra keys are 400. */
export const TargetInput = z.object({ dollars: dollars.nullable() }).strict();
export type TargetInput = z.infer<typeof TargetInput>;

const Stored = z.object({ dollars }).strict();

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
  await setSetting(TARGET_SETTING_KEY, value === null ? null : { dollars: value }, uuid.safeParse(editorId).success ? editorId : undefined);
}
