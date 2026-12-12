import { QueryTypes } from 'sequelize';
import { sequelize } from '../../config/database';
import ContentItem from '../../models/ContentItem';
import { ContentPlanSlot } from '../../models/brandContentModels';
import type { MixReport } from './mixGuard';
import type { ExistingSlot } from './planner';

/**
 * The planner's writes (BE3.3). Every write is guarded so the planner can run twice, or race the approval
 * queue, without changing a slot it does not own:
 *   - create: INSERT ... ON CONFLICT (brand_id, local_date, slot_key) DO NOTHING (the table's unique key).
 *   - fill:   ONE transaction that moves the slot open -> planned|needs_media only WHERE state = 'open', and
 *             the idea new -> planned only WHERE its state is 'new'. If either guard misses (someone else
 *             got there first) the transaction rolls back and fill returns false; nothing is half-written.
 *   - reopen reasons and the mix report touch only the columns the planner owns.
 * FAILURE: a database error propagates to the job, which logs it per brand (plannerJob.ts). Nothing retries
 * inside: the next daily run re-plans whatever is still open.
 */

export interface NewSlotRow {
  tenant_id: string; brand_id: string; local_date: string; slot_key: string; scheduled_for: Date;
  pillar: string; format: string; fallback_format: string | null; cta_audience: string | null; reason: string | null;
}

export interface FillPatch { state: 'planned' | 'needs_media'; format: string; reason: string | null }

export interface PlanStore {
  slots(brandId: string, dates: readonly string[]): Promise<ExistingSlot[]>;
  /** Inserts an open slot; returns its id, or null when the (brand, date, slot) row already exists. */
  create(row: NewSlotRow): Promise<string | null>;
  fill(brandId: string, slotId: string, ideaId: string, patch: FillPatch): Promise<boolean>;
  setOpenReason(slotId: string, reason: string): Promise<void>;
  attachMix(brandId: string, dates: readonly string[], report: MixReport): Promise<void>;
}

export const sequelizePlanStore: PlanStore = {
  async slots(brandId, dates) {
    const rows = await ContentPlanSlot.findAll({ where: { brand_id: brandId, local_date: [...dates] } });
    return rows.map((r) => ({
      id: r.id, local_date: String(r.local_date).slice(0, 10), slot_key: r.slot_key, state: r.state, idea_item_id: r.idea_item_id,
    }));
  },
  async create(row) {
    // Raw SQL for ON CONFLICT DO NOTHING ... RETURNING, which the model's create() cannot express.
    const out = await sequelize.query<{ id: string }>(
      `INSERT INTO content_plan_slots (tenant_id, brand_id, local_date, slot_key, scheduled_for, pillar, format, fallback_format, cta_audience, state, reason)
       VALUES (:tenant_id, :brand_id, :local_date, :slot_key, :scheduled_for, :pillar, :format, :fallback_format, :cta_audience, 'open', :reason)
       ON CONFLICT (brand_id, local_date, slot_key) DO NOTHING
       RETURNING id`,
      { replacements: { ...row, scheduled_for: row.scheduled_for.toISOString() }, type: QueryTypes.SELECT },
    );
    return out[0]?.id ?? null;
  },
  async fill(brandId, slotId, ideaId, patch) {
    return sequelize.transaction(async (transaction) => {
      const [slotRows] = await ContentPlanSlot.update(
        { idea_item_id: ideaId, state: patch.state, format: patch.format, reason: patch.reason },
        { where: { id: slotId, brand_id: brandId, state: 'open' }, transaction },
      );
      // Only the nested idea state changes (jsonb_set), guarded on it still being 'new'. Through the model, so
      // no raw SQL ever updates content_items (brandDryRunPublish.test.ts guards that no status bypasses approval).
      // The two 'as never' casts: Sequelize's update() types accept neither a Fn as an attribute value nor a
      // nested JSON path key ('metadata.idea.state') in where, though both work at runtime (ideaStore.ts
      // queries the same path). brandPlanner.integration.test.ts proves the write and both guards on Postgres.
      const [ideaRows] = await ContentItem.update(
        { metadata: sequelize.fn('jsonb_set', sequelize.col('metadata'), '{idea,state}', '"planned"') } as never,
        { where: { id: ideaId, brand_id: brandId, status: 'idea', 'metadata.idea.state': 'new' } as never, transaction },
      );
      if (slotRows !== 1 || ideaRows !== 1) throw new FillRaceLost();
      return true;
    }).catch((err: unknown) => {
      if (err instanceof FillRaceLost) return false;
      throw err;
    });
  },
  async setOpenReason(slotId, reason) {
    await ContentPlanSlot.update({ reason }, { where: { id: slotId, state: 'open' } });
  },
  async attachMix(brandId, dates, report) {
    await ContentPlanSlot.update({ mix_report: report as unknown as Record<string, unknown> }, { where: { brand_id: brandId, local_date: [...dates] } });
  },
};

/** Thrown inside the fill transaction to roll it back when a guard misses; never escapes `fill`. */
class FillRaceLost extends Error {
  constructor() { super('slot or idea changed before the planner could fill it'); this.name = 'FillRaceLost'; }
}
