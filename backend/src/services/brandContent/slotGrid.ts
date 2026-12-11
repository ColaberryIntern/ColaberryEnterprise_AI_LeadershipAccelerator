import { addDays, isoWeekday, zonedToUtc } from './zonedTime';

/**
 * slotGrid (BE1.3, R1.3): one week of the brand's slot grid, with the local and UTC time of each slot.
 * Pure: the program comes in, the slots go out. Times are wall-clock in the brand's zone (Central by
 * default) and stored as UTC, so 7:45 AM stays 7:45 AM Central across both DST changes.
 */

export const DAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const;
export type Day = typeof DAYS[number];

export interface GridSlotSpec {
  day: string;
  slot_key: string;
  pillar: string;
  format: string;
  fallback_format?: string;
  label?: string;
  cta?: string;
  also_publish?: string;
}

export interface SlotGridProgram {
  slot_grid: { slot_times_local: Record<string, string>; slots: readonly GridSlotSpec[] };
}

export interface GridSlot {
  day: Day;
  slot_key: string;
  local_date: string;
  local_time: string;
  scheduled_for: Date;
  pillar: string;
  format: string;
  fallback_format: string | null;
  cta_audience: string | null;
  also_publish: string | null;
  label: string | null;
}

/**
 * The slots of the week starting `weekStart` (a Monday, YYYY-MM-DD, local), in day order and, within a
 * day, in time order. A slot with an unknown day or a slot key with no time is a program defect and
 * throws, naming the slot, rather than being dropped.
 */
export function slotGrid(program: SlotGridProgram, weekStart: string, timeZone = 'America/Chicago'): GridSlot[] {
  if (isoWeekday(weekStart) !== 0) throw new RangeError(`weekStart ${weekStart} is not a Monday`);
  const times = program.slot_grid.slot_times_local;
  const slots = program.slot_grid.slots.map((s): GridSlot => {
    const dayIndex = DAYS.indexOf(s.day as Day);
    if (dayIndex < 0) throw new RangeError(`Slot ${s.day}/${s.slot_key}: unknown day "${s.day}"`);
    const localTime = times[s.slot_key];
    if (!localTime) throw new RangeError(`Slot ${s.day}/${s.slot_key}: no time for slot key "${s.slot_key}"`);
    const localDate = addDays(weekStart, dayIndex);
    return {
      day: DAYS[dayIndex],
      slot_key: s.slot_key,
      local_date: localDate,
      local_time: localTime,
      scheduled_for: zonedToUtc(localDate, localTime, timeZone),
      pillar: s.pillar,
      format: s.format,
      fallback_format: s.fallback_format ?? null,
      cta_audience: s.cta ?? null,
      also_publish: s.also_publish ?? null,
      label: s.label ?? null,
    };
  });
  return slots.sort((a, b) => a.scheduled_for.getTime() - b.scheduled_for.getTime());
}
