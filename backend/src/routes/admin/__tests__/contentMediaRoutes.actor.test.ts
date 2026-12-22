/**
 * The media routes pass the acting admin (id AND email) as the actor of the recorded edit (Release 4 pre-deploy audit,
 * pair 7). Attaching or detaching media on an approved post invalidates the approval, and the invalidation event must
 * name who did it. The service behavior itself is proven in services/media/__tests__/mediaAfterApproval.test.ts.
 */

import express from 'express';
import request from 'supertest';
import jwt from 'jsonwebtoken';

jest.mock('../../../config/env', () => ({ env: { jwtSecret: 'test-secret', nodeEnv: 'test', publicAppUrl: 'https://enterprise.colaberry.ai' } }));

const ITEM_ID = '5b0d7c1e-2a4f-4c3b-9e8d-0f1a2b3c4d5e';
const ASSET_ID = '9c1e2d3f-4a5b-4c6d-8e7f-0a1b2c3d4e5f';
const ADMIN_ID = '7865c726-ea85-4ed3-bbd7-8413e334ecad';
const ACTOR = { adminId: ADMIN_ID, email: 'ali@colaberry.com' };
const mockFindByPk = jest.fn();
const mockAssetFindByPk = jest.fn();
jest.mock('../../../models', () => ({
  ContentItem: { findByPk: (...a: unknown[]) => mockFindByPk(...a) },
  MediaAsset: { findByPk: (...a: unknown[]) => mockAssetFindByPk(...a) },
}));
const mockGuard = jest.fn();
const mockRecordAlt = jest.fn();
jest.mock('../../../services/media/attachedAssetGuard', () => ({
  assertAltTextEditable: (...a: unknown[]) => mockGuard(...a),
  recordAltTextEdit: (...a: unknown[]) => mockRecordAlt(...a),
  approvedPostsCarrying: jest.fn(async () => []),
}));
const mockUpdateAsset = jest.fn();
jest.mock('../../../services/media/mediaLibraryService', () => {
  const actual = jest.requireActual('../../../services/media/mediaLibraryService');
  return { ...actual, updateLibraryAsset: (...a: unknown[]) => mockUpdateAsset(...a), toLibraryViewResolved: jest.fn(async () => ({})) };
});
jest.mock('../../../models/ContentItem', () => ({
  CONTENT_ITEM_STATUSES: ['idea', 'draft', 'ready_for_review', 'changes_requested', 'approved', 'scheduled', 'publishing', 'published', 'validation_failed', 'publish_failed', 'partially_published', 'archived'],
}));
jest.mock('../../../models/BrandGovernanceRule', () => ({ __esModule: true, default: {} }));
jest.mock('../../../services/launchSafety', () => { const __m = ({ isKillSwitchActive: jest.fn(async () => false) }); return { ...__m, isKillSwitchActiveStrict: () => __m.isKillSwitchActive() }; });
jest.mock('../../../modules/tenancy/adminScopeBridge', () => ({
  adminTenantScope: jest.fn(async () => ({ mode: 'migration_open' })),
  scopeAllows: () => true,
}));
const mockDetach = jest.fn();
const mockAttachExisting = jest.fn();
jest.mock('../../../services/media/mediaAssetService', () => {
  const actual = jest.requireActual('../../../services/media/mediaAssetService');
  return {
    ...actual,
    detachMedia: (...a: unknown[]) => mockDetach(...a),
    attachExistingAsset: (...a: unknown[]) => mockAttachExisting(...a),
    listItemMedia: jest.fn(async () => []),
  };
});

import contentMediaRoutes from '../contentMediaRoutes';
import contentLibraryRoutes from '../contentLibraryRoutes';

const token = () => jwt.sign({ sub: ADMIN_ID, email: 'ali@colaberry.com', role: 'super_admin' }, 'test-secret');
function app() {
  const a = express();
  a.use(express.json());
  a.use(contentMediaRoutes);
  a.use(contentLibraryRoutes);
  return a;
}

beforeEach(() => {
  mockFindByPk.mockReset().mockResolvedValue({ id: ITEM_ID, tenant_id: 'tenant-1' });
  mockDetach.mockReset().mockResolvedValue(undefined);
  mockAssetFindByPk.mockReset().mockResolvedValue({ id: ASSET_ID, tenant_id: 'tenant-1', alt_text: 'The old description' });
  mockGuard.mockReset().mockResolvedValue(undefined);
  mockRecordAlt.mockReset().mockResolvedValue([]);
  mockUpdateAsset.mockReset().mockImplementation(async (a: unknown) => a);
  mockAttachExisting.mockReset().mockResolvedValue({ mediaAssetId: ASSET_ID, position: 0, alreadyAttached: false });
});

describe('media routes pass the acting admin as the actor', () => {
  it('DELETE /api/admin/content/:id/media/:assetId', async () => {
    const res = await request(app()).delete(`/api/admin/content/${ITEM_ID}/media/${ASSET_ID}`).set('Authorization', `Bearer ${token()}`);
    expect(res.status).toBe(200);
    expect(mockDetach).toHaveBeenCalledWith(ITEM_ID, ASSET_ID, ACTOR);
  });

  it('POST /api/admin/content/:id/media/existing', async () => {
    const res = await request(app()).post(`/api/admin/content/${ITEM_ID}/media/existing`).set('Authorization', `Bearer ${token()}`).send({ media_asset_id: ASSET_ID });
    expect(res.status).toBe(201);
    expect(mockAttachExisting).toHaveBeenCalledWith({ contentItemId: ITEM_ID, mediaAssetId: ASSET_ID, actor: ACTOR });
  });

  it('an unauthenticated detach never reaches the service', async () => {
    const res = await request(app()).delete(`/api/admin/content/${ITEM_ID}/media/${ASSET_ID}`);
    expect(res.status).toBe(401);
    expect(mockDetach).not.toHaveBeenCalled();
  });
});

describe('PATCH /api/admin/marketing/library/:id: a description change on a file an approved post carries', () => {
  const patch = (body: Record<string, unknown>) => request(app()).patch(`/api/admin/marketing/library/${ASSET_ID}`).set('Authorization', `Bearer ${token()}`).send(body);

  it('is refused with 409 and nothing is written', async () => {
    const { WorkflowError } = jest.requireActual('../../../services/content/contentWorkflowService');
    mockGuard.mockRejectedValue(new WorkflowError('on an approved post', 409, 'AssetOnApprovedPost'));
    const res = await patch({ alt_text: 'A new description nobody approved' });
    expect(res.status).toBe(409);
    expect(mockGuard).toHaveBeenCalledWith(ASSET_ID);
    expect(mockUpdateAsset).not.toHaveBeenCalled();
    expect(mockRecordAlt).not.toHaveBeenCalled();
  });

  it('when allowed, records the change on the unapproved posts carrying the file, as the acting admin, before writing it', async () => {
    expect((await patch({ alt_text: 'A clearer description' })).status).toBe(200);
    expect(mockUpdateAsset).toHaveBeenCalledTimes(1);
    expect(mockRecordAlt).toHaveBeenCalledWith(ASSET_ID, ACTOR);
    expect(mockRecordAlt.mock.invocationCallOrder[0]).toBeLessThan(mockUpdateAsset.mock.invocationCallOrder[0]);
  });

  it('if recording the change fails, the description is not written, so a retry still records it', async () => {
    mockRecordAlt.mockRejectedValue(new Error('database down'));
    expect((await patch({ alt_text: 'A clearer description' })).status).toBe(500);
    expect(mockUpdateAsset).not.toHaveBeenCalled();
  });

  it('is not checked when the description is unchanged or not sent (tags only)', async () => {
    expect((await patch({ tags: ['class'] })).status).toBe(200);
    expect((await patch({ alt_text: 'The old description' })).status).toBe(200);
    expect(mockGuard).not.toHaveBeenCalled();
    expect(mockRecordAlt).not.toHaveBeenCalled();
    expect(mockUpdateAsset).toHaveBeenCalledTimes(2);
  });
});
