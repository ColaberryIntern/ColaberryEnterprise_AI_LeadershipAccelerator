/**
 * POST /api/admin/content/:id/links passes the acting admin as the actor of the recorded edit (BE7.4 follow-up 4).
 * Minting a link on an approved post invalidates the approval; the invalidation event must name who did it, so the
 * route hands generateItemLinks the admin's id AND email, not just the creator id. The service behavior itself is
 * proven in services/publishing/__tests__/composerLinkAfterApproval.test.ts.
 */

import express from 'express';
import request from 'supertest';
import jwt from 'jsonwebtoken';

jest.mock('../../../config/env', () => ({ env: { jwtSecret: 'test-secret', nodeEnv: 'test', publicAppUrl: 'https://enterprise.colaberry.ai' } }));

const ITEM_ID = '5b0d7c1e-2a4f-4c3b-9e8d-0f1a2b3c4d5e';
const ADMIN_ID = '7865c726-ea85-4ed3-bbd7-8413e334ecad';
const mockFindByPk = jest.fn();
jest.mock('../../../models', () => ({
  ContentItem: { findByPk: (...a: unknown[]) => mockFindByPk(...a) },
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
const mockGenerate = jest.fn();
jest.mock('../../../services/content/composerLinkService', () => {
  const actual = jest.requireActual('../../../services/content/composerLinkService');
  return { ...actual, generateItemLinks: (...a: unknown[]) => mockGenerate(...a) };
});

import contentComposerRoutes from '../contentComposerRoutes';

const token = () => jwt.sign({ sub: ADMIN_ID, email: 'ali@colaberry.com', role: 'super_admin' }, 'test-secret');
function app() {
  const a = express();
  a.use(express.json());
  a.use(contentComposerRoutes);
  return a;
}

beforeEach(() => {
  mockFindByPk.mockReset().mockResolvedValue({ id: ITEM_ID, tenant_id: 'tenant-1' });
  mockGenerate.mockReset().mockResolvedValue([]);
});

describe('POST /api/admin/content/:id/links', () => {
  it('passes the acting admin (id and email) as the actor of the recorded edit', async () => {
    const res = await request(app()).post(`/api/admin/content/${ITEM_ID}/links`).set('Authorization', `Bearer ${token()}`)
      .send({ destination_url: 'https://enterprise.colaberry.ai/free-class' });
    expect(res.status).toBe(200);
    expect(mockGenerate).toHaveBeenCalledTimes(1);
    expect(mockGenerate).toHaveBeenCalledWith(ITEM_ID, 'https://enterprise.colaberry.ai/free-class', ADMIN_ID, { adminId: ADMIN_ID, email: 'ali@colaberry.com' });
  });

  it('an unauthenticated call never reaches the link service', async () => {
    const res = await request(app()).post(`/api/admin/content/${ITEM_ID}/links`).send({ destination_url: 'https://enterprise.colaberry.ai/free-class' });
    expect(res.status).toBe(401);
    expect(mockGenerate).not.toHaveBeenCalled();
  });
});
