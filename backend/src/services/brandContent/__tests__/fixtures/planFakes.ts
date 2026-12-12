/**
 * An in-memory content_plan_slots store with the same guards as plannerStore.ts (create once per brand/date/slot,
 * fill only an open slot with an idea not used yet), for tests that run the planner behind another job.
 */
import type { ExistingSlot, PlanIdea } from '../../planner';
import type { PlannerDeps } from '../../plannerJob';
import type { FillPatch, NewSlotRow, PlanStore } from '../../plannerStore';
import type { ProgramView } from '../../programStore';

export interface PlanRow extends ExistingSlot, Omit<NewSlotRow, 'local_date' | 'slot_key'> {}

export function memoryPlan(ideasOf: (brandId: string) => Promise<PlanIdea[]>, now: () => Date) {
  const rows: PlanRow[] = [];
  const used = new Set<string>();
  let n = 0;
  const store: PlanStore = {
    async slots(brandId, dates) {
      return rows.filter((r) => r.brand_id === brandId && dates.includes(r.local_date))
        .map(({ id, local_date, slot_key, state, idea_item_id }) => ({ id, local_date, slot_key, state, idea_item_id }));
    },
    async create(row) {
      if (rows.some((r) => r.brand_id === row.brand_id && r.local_date === row.local_date && r.slot_key === row.slot_key)) return null;
      n += 1;
      rows.push({ ...row, id: `slot${n}`, state: 'open', idea_item_id: null });
      return `slot${n}`;
    },
    async fill(brandId, slotId, ideaId, patch: FillPatch) {
      const r = rows.find((x) => x.id === slotId && x.brand_id === brandId);
      if (!r || r.state !== 'open' || used.has(ideaId)) return false;
      Object.assign(r, { state: patch.state, format: patch.format, reason: patch.reason, idea_item_id: ideaId });
      used.add(ideaId);
      return true;
    },
    async setOpenReason(slotId, reason) {
      const r = rows.find((x) => x.id === slotId);
      if (r && r.state === 'open') r.reason = reason;
    },
    async attachMix() { /* the mix report is the planner's own concern, tested in brandPlanner.test.ts */ },
  };
  const deps = (programs: ProgramView[] = []): PlannerDeps => ({
    programs: async () => programs,
    ideas: async (brandId) => (await ideasOf(brandId)).filter((i) => !used.has(i.id)),
    store, now,
  });
  return { rows, used, store, deps };
}
