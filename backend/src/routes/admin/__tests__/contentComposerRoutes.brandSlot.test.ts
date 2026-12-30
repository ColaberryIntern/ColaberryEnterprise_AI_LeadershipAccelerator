/**
 * GET /api/admin/content: a brand-engine post carries `brand_slot` (its slot's time, media, and the brand engine link) so
 * the Brands page Approvals tab can show what is about to post (Ali, 2026-12-29). Any other post is sent exactly as
 * before, with no such field.
 */
import express from 'express';
import request from 'supertest';
import jwt from 'jsonwebtoken';

jest.mock('../../../config/env', () => ({ env: { jwtSecret: 'test-secret', nodeEnv: 'test', publicAppUrl: 'https://enterprise.colaberry.ai' } }));

const BRAND = '280162e1-3e36-434a-a23c-342545777e1b';
const row = (id: string, extra: Record<string, unknown> = {}) => {
  const plain = { id, tenant_id: 't-1', brand_id: BRAND, title: `Post ${id}`, canonical_body: 'Body', content_type: 'document', status: 'ready_for_review', revision: 2, ...extra };
  return { ...plain, toJSON: () => plain };
};
const mockFindAll = jest.fn();
const mockSlots = jest.fn();
jest.mock('../../../models', () => ({
  ContentItem: { findAll: (...a: unknown[]) => mockFindAll(...a) },
  ContentPlanSlot: { findAll: (...a: unknown[]) => mockSlots(...a) },
  Brand: { findByPk: jest.fn() },
}));
jest.mock('../../../models/ContentItem', () => ({
  CONTENT_ITEM_STATUSES: ['idea', 'draft', 'ready_for_review', 'changes_requested', 'approved', 'scheduled', 'publishing', 'published', 'validation_failed', 'publish_failed', 'partially_published', 'archived'],
}));
jest.mock('../../../models/BrandGovernanceRule', () => ({ __esModule: true, default: {} }));
jest.mock('../../../services/launchSafety', () => { const __m = ({ isKillSwitchActive: jest.fn(async () => false) }); return { ...__m, isKillSwitchActiveStrict: () => __m.isKillSwitchActive() }; });
jest.mock('../../../modules/tenancy/adminScopeBridge', () => ({
  adminTenantScope: jest.fn(async () => ({ mode: 'migration_open' })),
  scopeAllows: () => true,
}));
jest.mock('../../../services/media/mediaAssetService', () => ({
  listItemMedia: jest.fn(async () => [{ mimeType: 'application/pdf', url: null, pages: 7, position: 0 }]),
}));

import contentComposerRoutes from '../contentComposerRoutes';

const token = () => jwt.sign({ sub: '7865c726-ea85-4ed3-bbd7-8413e334ecad', email: 'ali@colaberry.com', role: 'super_admin' }, 'test-secret');
const list = () => {
  const a = express();
  a.use(express.json());
  a.use(contentComposerRoutes);
  return request(a).get(`/api/admin/content?brand_id=${BRAND}&status=ready_for_review`).set('Authorization', `Bearer ${token()}`);
};

beforeEach(() => {
  mockFindAll.mockReset().mockResolvedValue([row('brand-post'), row('plain-post', { content_type: 'text' })]);
  mockSlots.mockReset().mockResolvedValue([{ id: 'slot-1', brand_id: BRAND, content_item_id: 'brand-post', scheduled_for: new Date('2026-12-31T13:45:00Z'), state: 'ready_for_review' }]);
});

describe('GET /api/admin/content brand_slot', () => {
  it('adds the slot summary to a brand post and leaves any other post unchanged', async () => {
    const res = await list();
    expect(res.status).toBe(200);
    const [brand, plain] = res.body.items;
    expect(brand.brand_slot).toEqual({
      slot_id: 'slot-1', brand_id: BRAND, scheduled_for: '2026-12-31T13:45:00.000Z', state: 'ready_for_review',
      media_kind: 'carousel', slides: 7, thumbnail_url: null, engine_url: `/admin/marketing/brand-engine?brand=${BRAND}&tab=week`,
    });
    expect(brand).toMatchObject({ id: 'brand-post', title: 'Post brand-post', revision: 2 });
    expect(plain).not.toHaveProperty('brand_slot');
    expect(plain).toMatchObject({ id: 'plain-post', content_type: 'text' });
  });

  it('with no brand post the list is exactly the items, and a slot read failure is a 500, never an empty queue', async () => {
    mockSlots.mockResolvedValue([]);
    const ok = await list();
    expect(ok.body.items.every((i: Record<string, unknown>) => !('brand_slot' in i))).toBe(true);
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    mockSlots.mockRejectedValue(Object.assign(new Error('db down'), { name: 'SequelizeConnectionError' }));
    const bad = await list();
    expect(bad.status).toBe(500);
    expect(bad.body.error_class).toBe('InternalError');
  });
});
