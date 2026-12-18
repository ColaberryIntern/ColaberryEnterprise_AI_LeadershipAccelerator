/**
 * Test fixture for the brand engine's approval queue (BE2.1; reused by BE2.2 to BE2.4).
 *
 * Works against the in-memory fake models (services/publishing/__tests__/fakeModels.ts) extended with
 * a ContentPlanSlot fake. The calling test file must mock '../../../models' like this:
 *
 *   jest.mock('../../../models', () => {
 *     const { makeFakeModelSet, fakeModel } = require('../../publishing/__tests__/fakeModels');
 *     const { SLOT_DEFAULTS } = require('./fixtures/slotDefaults'); // NOT brandQueueFixture: it imports the composer
 *     return { ...makeFakeModelSet(), ContentPlanSlot: fakeModel('ContentPlanSlot', 'cpslot', SLOT_DEFAULTS) };
 *   });
 *
 * Everything else is the REAL content workflow: variants are generated and validated by the composer,
 * and "in review" is reached through runComposerAction('send_for_approval'), so decideApproval finds a
 * genuine pending request (without one it answers 409 NoOpenRequest).
 */
import type { FakeModel, FakeModelSet } from '../../../publishing/__tests__/fakeModels';
import { generateItemVariants, validateItem } from '../../../content/composerService';
import { runComposerAction } from '../../../content/composerActionService';
import type { Actor } from '../../../content/contentWorkflowService';
import type { ProviderKey } from '../../../publishing/providerCapabilities';

export { SLOT_DEFAULTS } from './slotDefaults';

export type QueueModels = FakeModelSet & { ContentPlanSlot: FakeModel };

export interface BrandQueueFixture {
  brandId: string;
  /** A validated draft post on the brand (one variant, X unless the caller names another network). Its revision is whatever composing left it at. */
  post(body?: string): Promise<string>;
  /** A post sent for approval through the composer action, so it has a real pending request. */
  postInReview(body?: string): Promise<string>;
  /** A slot at `at` (UTC) for the brand; local_date is the Central date (CST, UTC-6, which covers Dec-Mar fixtures). */
  slot(at: Date, itemId: string | null, key?: string): Promise<string>;
  /** The item's current revision: what an approver loading the page would see. */
  revision(itemId: string): Promise<number>;
}

export async function makeBrandQueueFixture(models: QueueModels, author: Actor, provider: ProviderKey = 'x'): Promise<BrandQueueFixture> {
  const brand = await models.Brand.create({ tenant_id: 't-1', slug: 'workflow-architect', name: 'The Workflow Architect', status: 'active', timezone: 'America/Chicago' });
  const brandId = brand.id as string;

  async function post(body = 'Join us Thursday.'): Promise<string> {
    const item = await models.ContentItem.create({ tenant_id: 't-1', brand_id: brandId, title: 'Post', canonical_body: body, content_type: 'text', status: 'draft', revision: 1 });
    await generateItemVariants(item.id, [provider], author);
    const v = await validateItem(item.id);
    if (!v.ok) throw new Error('fixture post failed validation');
    return item.id as string;
  }

  return {
    brandId,
    post,
    async postInReview(body) {
      const id = await post(body);
      await runComposerAction(id, 'send_for_approval', author, null);
      return id;
    },
    async slot(at, itemId, key = 'am') {
      const localDate = new Date(at.getTime() - 6 * 3600_000).toISOString().slice(0, 10);
      const s = await models.ContentPlanSlot.create({ tenant_id: 't-1', brand_id: brandId, local_date: localDate, slot_key: key, scheduled_for: at, pillar: 'build', format: 'text', content_item_id: itemId });
      return s.id as string;
    },
    async revision(itemId) {
      return ((await models.ContentItem.findByPk(itemId))!.revision ?? 1) as number;
    },
  };
}
