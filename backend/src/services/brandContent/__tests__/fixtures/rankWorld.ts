import profile from '../../seedData/brand_profile.json';
import weeklySlots from '../../seedData/weekly_slots.json';
import { slotGrid, type GridSlotSpec, type SlotGridProgram } from '../../slotGrid';
import { slotKey, type ExistingSlot, type PlanIdea, type PlanWeekInput } from '../../planner';
import type { PillarCap } from '../../mixGuard';

/**
 * Release 5, W3: one realistic week of planner input (the seeded grid, every kind of idea, a kept slot, an open slot, and
 * a clock mid-Monday so one slot is past). `plannerNoRank.json` is planWeek's output for it, RECORDED FROM THE CODE BEFORE
 * W3 CHANGED planner.ts, so "no rank means today's plan" is checked against the real old behavior, not a re-derivation.
 */
export const RANK_WEEK = '2026-12-21';
export const RANK_NOW = new Date('2026-12-21T16:00:00Z'); // Monday 10:00 AM Central: mon.am (7:45) is past
export const RANK_FIELDS = { pillars: profile.pillars, slot_grid: { slot_times_local: weeklySlots.slot_times_local, slots: weeklySlots.slots } };

const day = (n: number) => new Date(Date.UTC(2026, 11, n, 12));
export const RANK_IDEAS: PlanIdea[] = [
  { id: 'i-typed-teardown-old', source: 'typed', source_ref: null, pillar: 'teardown', created_at: day(1) },
  { id: 'i-typed-teardown-new', source: 'typed', source_ref: null, pillar: 'teardown', created_at: day(9) },
  { id: 'i-voice-pov', source: 'voice', source_ref: null, pillar: 'pov', created_at: day(3) },
  { id: 'i-typed-pov', source: 'typed', source_ref: null, pillar: 'pov', created_at: day(4) },
  { id: 'i-typed-loose-a', source: 'typed', source_ref: null, pillar: null, created_at: day(2) },
  { id: 'i-voice-loose-b', source: 'voice', source_ref: null, pillar: null, created_at: day(5) },
  { id: 'i-typed-conversation', source: 'typed', source_ref: null, pillar: 'conversation', created_at: day(6) },
  { id: 'i-six-promo', source: 'monday_session', source_ref: 's1:promo', pillar: null, created_at: day(14), six_role: 'promo' },
  { id: 'i-six-recap', source: 'monday_session', source_ref: 's1:recap:0', pillar: null, created_at: day(14), six_role: 'recap' },
  { id: 'i-six-hook', source: 'monday_session', source_ref: 's1:moment:0', pillar: null, created_at: day(14), six_role: 'clip_hook' },
  { id: 'i-moment-old', source: 'monday_session', source_ref: 's0:moment:3', pillar: null, created_at: day(7) },
  { id: 'i-quote', source: 'monday_session', source_ref: 's0:quote', pillar: null, created_at: day(7) },
  { id: 'i-shipped-a', source: 'shipped_work', source_ref: 'shipped:a', pillar: null, created_at: day(8) },
  { id: 'i-shipped-b', source: 'shipped_work', source_ref: 'shipped:b', pillar: null, created_at: day(10) },
  { id: 'i-backlog-a', source: 'backlog', source_ref: 'clip:a', pillar: null, created_at: day(1) },
  { id: 'i-backlog-b', source: 'backlog', source_ref: 'clip:b', pillar: null, created_at: day(2) },
  { id: 'i-backlog-c', source: 'backlog', source_ref: 'clip:c', pillar: null, created_at: day(3) },
];

export const RANK_EXISTING: ExistingSlot[] = [
  { id: 'kept-approved', local_date: '2026-12-21', slot_key: 'am', state: 'approved', idea_item_id: 'i-earlier' },
  { id: 'still-open', local_date: '2026-12-23', slot_key: 'am', state: 'open', idea_item_id: null },
  { id: 'kept-drafted', local_date: '2026-12-26', slot_key: 'am', state: 'drafted', idea_item_id: 'i-earlier-2' },
];

/** The same input plannerJob.planBrandWeek builds for this program and week. */
export function rankInput(over: Partial<PlanWeekInput> = {}): PlanWeekInput {
  const fields = RANK_FIELDS as unknown as SlotGridProgram & { pillars: PillarCap[] };
  const grid = slotGrid(fields, RANK_WEEK);
  const sources = new Map(grid.map((g) => {
    const spec = fields.slot_grid.slots.find((s: GridSlotSpec) => s.day === g.day && s.slot_key === g.slot_key) as { source?: string } | undefined;
    return [slotKey(g.local_date, g.slot_key), spec?.source ?? null] as const;
  }));
  return { grid, sources, ideas: RANK_IDEAS, existing: RANK_EXISTING, pillars: fields.pillars, now: RANK_NOW, ...over };
}
