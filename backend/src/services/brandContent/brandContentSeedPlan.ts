import brandProfile from './seedData/brand_profile.json';
import weeklySlots from './seedData/weekly_slots.json';
import { brandContentRuleSet } from './brandContentRules';
import type { RuleSetDraft } from '../content/brandGovernanceSeed';
import type { GridSlotSpec } from './slotGrid';

/**
 * What the Brand Content Engine seed writes (BE1.2). Pure: no database, so the whole plan is
 * testable and `--dry` can print it exactly.
 *
 * The JSON files are copies of the kit's seed/ folder (docs/brand-content-engine/seed). A test
 * pins them byte for byte, so the two cannot drift silently.
 */

/**
 * THE ONE PLACE THE BRAND'S NAME LIVES (M0 Q1). Default option A, "The Workflow Architect".
 * If Ali chooses option B (his own name, with A.L.I. as the AI avatar), change these two values
 * before the production seed runs. Nothing else in the engine hard-codes the name.
 */
export const ENGINE_BRAND = {
  slug: 'workflow-architect',
  name: 'The Workflow Architect',
  timezone: 'America/Chicago',
  tenantSlug: 'colaberry',
} as const;

/** Values from the kit that are still open decisions are stored as null, never as the word DECIDE. */
const DECIDE = 'DECIDE';
const decided = (v: unknown): unknown => (typeof v === 'string' && v.startsWith(DECIDE) ? null : v);

/** The default daily AI cap when the kit leaves it open (R0 design note, section 3). */
export const DEFAULT_DAILY_AI_CAP_USD = 5;

export interface ProgramSeed {
  voice: Record<string, unknown>;
  pillars: Array<{ key: string; label: string; min_per_week: number; max_per_week: number }>;
  slot_grid: { slot_times_local: Record<string, string>; slots: GridSlotSpec[] };
  series: unknown[];
  ctas: Record<string, { text: string; destination: string | null; open_decision: boolean }>;
  link_placement: 'end_of_post' | 'first_comment';
  autonomy_level: 1 | 2;
  digest_time_local: string;
  daily_ai_cap_usd: number;
  clip_cutter_enabled: false;
  enabled: false;
}

export interface SeedPlan {
  brand: typeof ENGINE_BRAND;
  rules: RuleSetDraft;
  program: ProgramSeed;
}

export function buildSeedPlan(): SeedPlan {
  const p = brandProfile;
  const ctas: ProgramSeed['ctas'] = {};
  for (const [key, c] of Object.entries(p.calls_to_action)) {
    const destination = decided(c.destination) as string | null;
    ctas[key] = { text: c.text, destination, open_decision: c.destination !== null && destination === null };
  }
  const cap = decided(p.limits.daily_ai_cap);
  const autonomy = p.approval.autonomy_level;
  if (autonomy !== 1 && autonomy !== 2) throw new Error(`brand_profile.json: autonomy_level must be 1 or 2, got ${autonomy}`);
  if (weeklySlots.slots.length !== 14) throw new Error(`weekly_slots.json: expected 14 slots, got ${weeklySlots.slots.length}`);

  return {
    brand: ENGINE_BRAND,
    rules: brandContentRuleSet({ learner: p.calls_to_action.learner.text, business: p.calls_to_action.business.text }),
    program: {
      voice: { ...p.voice, positioning: p.positioning, catchphrase: p.catchphrase },
      pillars: p.pillars,
      slot_grid: { slot_times_local: weeklySlots.slot_times_local, slots: weeklySlots.slots },
      series: p.series,
      ctas,
      link_placement: p.publishing.first_comment_test ? 'first_comment' : 'end_of_post',
      autonomy_level: autonomy,
      digest_time_local: p.approval.digest_time_local,
      daily_ai_cap_usd: typeof cap === 'number' ? cap : DEFAULT_DAILY_AI_CAP_USD,
      clip_cutter_enabled: false,
      enabled: false,
    },
  };
}
