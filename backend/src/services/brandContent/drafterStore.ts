import { Op } from 'sequelize';
import { sequelize } from '../../config/database';
import ContentItem from '../../models/ContentItem';
import { ContentPlanSlot } from '../../models/brandContentModels';
import { ContentVariant } from '../../models';
import { generateItemVariants, validateItem } from '../content/composerService';

/**
 * The drafter's reads and writes (BE3.4). One draft is ONE transaction:
 *   - the ContentItem (status 'draft') is created,
 *   - the slot moves to 'drafted' and points at it, only WHERE it is still planned or needs_media and has
 *     no item (so a second run, or a racing run, can never draft a slot twice),
 *   - the idea moves planned -> used, only WHERE it is still planned (Ali dismissing it first wins).
 * If either guard misses, everything rolls back and save() says which. The LinkedIn variant and validateItem
 * run after the commit through the composer's own functions, so the item is a normal composer draft.
 * FAILURE: database errors propagate to the job, which logs them per slot (drafter.ts).
 */

export interface DraftableSlot {
  id: string; local_date: string; slot_key: string; scheduled_for: Date; pillar: string; format: string;
  fallback_format: string | null; cta_audience: string | null; idea_item_id: string; state: string; reason: string | null;
}

export interface NewDraft {
  /** The item's id, chosen before the save so its tracked link can be made first (BE7.1). */
  id?: string;
  tenant_id: string; brand_id: string; slot_id: string; idea_id: string; title: string; body: string;
  content_type: string; destination_url: string | null; metadata: Record<string, unknown>;
}

export type SaveResult = { saved: true; item_id: string } | { saved: false; reason: 'slot_taken' | 'idea_changed' };

export interface DrafterStore {
  draftable(brandId: string, now: Date, until: Date): Promise<DraftableSlot[]>;
  idea(brandId: string, ideaId: string): Promise<{ title: string; body: string } | null>;
  save(d: NewDraft): Promise<SaveResult>;
  /** Generates the LinkedIn variant, ties the offer post's tracked link to it, and runs validateItem; returns whether the item validates. */
  finish(itemId: string, trackedLinkId?: string | null): Promise<{ ok: boolean }>;
}

class GuardMissed extends Error {
  constructor(readonly reason: 'slot_taken' | 'idea_changed') { super(reason); this.name = 'GuardMissed'; }
}

export const sequelizeDrafterStore: DrafterStore = {
  async draftable(brandId, now, until) {
    const rows = await ContentPlanSlot.findAll({
      where: {
        brand_id: brandId, state: ['planned', 'needs_media'], content_item_id: null, idea_item_id: { [Op.ne]: null },
        scheduled_for: { [Op.gt]: now, [Op.lte]: until },
      },
      order: [['scheduled_for', 'ASC']],
    });
    return rows.map((r) => ({
      id: r.id, local_date: String(r.local_date).slice(0, 10), slot_key: r.slot_key, scheduled_for: new Date(r.scheduled_for), pillar: r.pillar,
      format: r.format, fallback_format: r.fallback_format, cta_audience: r.cta_audience, idea_item_id: r.idea_item_id as string, state: r.state, reason: r.reason,
    }));
  },
  async idea(brandId, ideaId) {
    const row = await ContentItem.findOne({ where: { id: ideaId, brand_id: brandId, status: 'idea' } });
    return row ? { title: row.title, body: row.canonical_body ?? '' } : null;
  },
  async save(d) {
    try {
      return await sequelize.transaction(async (transaction) => {
        // The creation-attributes type predates the model's declared fields; `as never` is the repo idiom
        // for create() on these models (composerService.ts uses `as any`).
        const item = await ContentItem.create({
          ...(d.id ? { id: d.id } : {}),
          tenant_id: d.tenant_id, brand_id: d.brand_id, title: d.title, canonical_body: d.body, content_type: d.content_type,
          status: 'draft', destination_url: d.destination_url, metadata: d.metadata,
        } as never, { transaction });
        const [slotRows] = await ContentPlanSlot.update(
          { content_item_id: item.id, state: 'drafted' },
          { where: { id: d.slot_id, brand_id: d.brand_id, content_item_id: null, state: ['planned', 'needs_media'] }, transaction },
        );
        if (slotRows !== 1) throw new GuardMissed('slot_taken');
        // Casts: Sequelize's update() types take neither a Fn value nor a nested JSON key in where; both work at
        // runtime (plannerStore.ts does the same, proven by brandPlanner.integration.test.ts).
        const [ideaRows] = await ContentItem.update(
          { metadata: sequelize.fn('jsonb_set', sequelize.col('metadata'), '{idea,state}', '"used"') } as never,
          { where: { id: d.idea_id, brand_id: d.brand_id, status: 'idea', 'metadata.idea.state': 'planned' } as never, transaction },
        );
        if (ideaRows !== 1) throw new GuardMissed('idea_changed');
        return { saved: true as const, item_id: item.id };
      });
    } catch (err) {
      if (err instanceof GuardMissed) return { saved: false, reason: err.reason };
      throw err;
    }
  },
  async finish(itemId, trackedLinkId) {
    await generateItemVariants(itemId, ['linkedin_member']);
    // tracked_link_id only, never link_url: the publisher adds link_url to any post whose text lacks it (postText.ts), so
    // a link Ali removed while editing would go out anyway. approveSlot holds the rest: what it shows is what posts.
    if (trackedLinkId) await ContentVariant.update({ tracked_link_id: trackedLinkId }, { where: { content_item_id: itemId, provider: 'linkedin_member' } });
    const v = await validateItem(itemId);
    return { ok: v.ok };
  },
};
