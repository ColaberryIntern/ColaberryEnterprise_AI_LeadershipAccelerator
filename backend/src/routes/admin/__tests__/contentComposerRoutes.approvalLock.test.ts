/**
 * POST /api/admin/content/:id/approval takes the brand slot lock (Release 4 pre-deploy audit, S5).
 *
 * The queue's approve already runs under a per-slot Postgres advisory lock (BE7.4 BREAK: a double click paid for the
 * talent review twice). The composer's approval route reached the same decideApproval without it. These tests pin
 * that the route runs the decision INSIDE withItemSlotLock, keyed on the post, and that a refused decision still
 * reaches the caller with its status. The real lock is proven in brandQueueLock.integration.test.ts.
 */

import express from 'express';
import request from 'supertest';
import jwt from 'jsonwebtoken';

jest.mock('../../../config/env', () => ({ env: { jwtSecret: 'test-secret', nodeEnv: 'test', publicAppUrl: 'https://enterprise.colaberry.ai' } }));

const ITEM_ID = '5b0d7c1e-2a4f-4c3b-9e8d-0f1a2b3c4d5e';
const mockFindByPk = jest.fn();
jest.mock('../../../models', () => ({
  ContentItem: { findByPk: (...a: unknown[]) => mockFindByPk(...a) },
  Brand: { findByPk: jest.fn() },
  // No brand slot: the post is decided exactly as before (the brand path is brandSharedApproval.test.ts).
  ContentPlanSlot: { findOne: jest.fn(async () => null) },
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

const trace: string[] = [];
const mockDecide = jest.fn();
jest.mock('../../../services/content/contentApprovalService', () => {
  const actual = jest.requireActual('../../../services/content/contentApprovalService');
  return { ...actual, decideApproval: (...a: unknown[]) => mockDecide(...a) };
});
const mockLock = jest.fn();
jest.mock('../../../services/brandContent/queueLock', () => ({
  withItemSlotLock: (itemId: string, action: () => Promise<unknown>) => mockLock(itemId, action),
}));

import contentComposerRoutes from '../contentComposerRoutes';
import { WorkflowError } from '../../../services/content/contentWorkflowService';

const token = () => jwt.sign({ sub: '7865c726-ea85-4ed3-bbd7-8413e334ecad', email: 'ali@colaberry.com', role: 'super_admin' }, 'test-secret');
function app() {
  const a = express();
  a.use(express.json());
  a.use(contentComposerRoutes);
  return a;
}
const approve = () => request(app()).post(`/api/admin/content/${ITEM_ID}/approval`).set('Authorization', `Bearer ${token()}`).send({ decision: 'approved' });

beforeEach(() => {
  trace.length = 0;
  mockFindByPk.mockReset().mockResolvedValue({ id: ITEM_ID, tenant_id: 'tenant-1' });
  mockLock.mockReset().mockImplementation(async (_id: string, action: () => Promise<unknown>) => {
    trace.push('lock');
    try { return await action(); } finally { trace.push('unlock'); }
  });
  mockDecide.mockReset().mockImplementation(async () => { trace.push('decide'); return { item: { id: ITEM_ID }, request: { id: 'r-1' } }; });
});

describe('POST /api/admin/content/:id/approval', () => {
  it('runs the decision inside the slot lock, keyed on the post', async () => {
    const res = await approve();
    expect(res.status).toBe(200);
    expect(mockLock).toHaveBeenCalledTimes(1);
    expect(mockLock.mock.calls[0][0]).toBe(ITEM_ID);
    expect(trace).toEqual(['lock', 'decide', 'unlock']);
    expect(mockDecide).toHaveBeenCalledWith(ITEM_ID, 'approved', expect.anything(), null, expect.any(Date));
  });

  it('a refused decision still reaches the caller with its status, and the lock is released', async () => {
    mockDecide.mockImplementation(async () => { trace.push('decide'); throw new WorkflowError('held: offers people', 409, 'TalentReview'); });
    const res = await approve();
    expect(res.status).toBe(409);
    expect(trace).toEqual(['lock', 'decide', 'unlock']);
  });

  it('a post the caller cannot see is 404 and takes no lock', async () => {
    mockFindByPk.mockResolvedValue(null);
    const res = await approve();
    expect(res.status).toBe(404);
    expect(mockLock).not.toHaveBeenCalled();
    expect(mockDecide).not.toHaveBeenCalled();
  });
});
