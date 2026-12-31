/**
 * Brand rules on the admin campaign API:
 *   - create requires a brand (400 when none resolves),
 *   - the list validates its brand filter and passes it through,
 *   - an update that changes the brand is guarded: 0 blocked sends saves, more than 0 is a
 *     409, and confirm_brand_change=true saves,
 *   - the preview endpoint is read-only.
 *
 * Services are mocked; no database is touched.
 */
import type { Request, Response } from 'express';

const resolveCampaignBrand = jest.fn();
const previewBrandChangeImpact = jest.fn();
const createCampaign = jest.fn();
const updateCampaign = jest.fn();
const listCampaigns = jest.fn();

jest.mock('../../services/campaignBrandAssignment', () => {
  class InvalidBrandError extends Error {
    readonly error_class = 'ValidationError';
    constructor(id: string) { super(`Unknown or inactive brand: ${id}`); this.name = 'InvalidBrandError'; }
  }
  return {
    InvalidBrandError,
    resolveCampaignBrand: (...a: unknown[]) => resolveCampaignBrand(...a),
    listAssignableBrands: jest.fn(),
  };
});
jest.mock('../../services/campaignBrandChangeGuard', () => ({
  previewBrandChangeImpact: (...a: unknown[]) => previewBrandChangeImpact(...a),
}));
jest.mock('../../services/campaignService', () => {
  class CampaignApprovalNotWritableError extends Error { fields: string[] = []; }
  return {
    CampaignApprovalNotWritableError,
    createCampaign: (...a: unknown[]) => createCampaign(...a),
    updateCampaign: (...a: unknown[]) => updateCampaign(...a),
    listCampaigns: (...a: unknown[]) => listCampaigns(...a),
  };
});

import { handleCreateCampaign, handleListCampaigns, handleUpdateCampaign } from '../adminCampaignController';
import { handleBrandChangePreview, BRAND_REQUIRED_MESSAGE } from '../adminCampaignBrandController';
import { InvalidBrandError } from '../../services/campaignBrandAssignment';

const CAMPAIGN = 'c0000000-0000-4000-8000-000000000001';
const BRAND_A = 'a0000000-0000-4000-8000-00000000000a';
const BRAND_B = 'b0000000-0000-4000-8000-00000000000b';

interface Spy { res: Response; status: number; payload: Record<string, unknown> | null }
function spyRes(): Spy {
  const out: Spy = { res: null as unknown as Response, status: 200, payload: null };
  out.res = {
    status(code: number) { out.status = code; return this; },
    json(body: Record<string, unknown>) { out.payload = body; return this; },
  } as unknown as Response;
  return out;
}
const next = jest.fn();
const req = (over: Partial<Request>): Request => ({ body: {}, params: {}, query: {}, ...over } as unknown as Request);

function impact(over: Record<string, unknown> = {}) {
  return {
    campaign_id: CAMPAIGN, current_brand_id: BRAND_A, new_brand_id: BRAND_B, unchanged: false,
    queued_sends: 0, blocked_sends: 0,
    blocked_by_reason: { preference_denies: 0, no_consent: 0, no_relationship: 0 },
    ...over,
  };
}

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(console, 'info').mockImplementation(() => undefined);
  resolveCampaignBrand.mockImplementation(async ({ brandId }: { brandId?: string | null }) =>
    brandId ? { brand_id: brandId, tenant_id: 't-1', resolved_from: 'explicit' } : { brand_id: null, tenant_id: null, resolved_from: 'none' });
  createCampaign.mockImplementation(async (p: Record<string, unknown>) => ({ id: CAMPAIGN, ...p }));
  updateCampaign.mockImplementation(async (_id: string, p: Record<string, unknown>) => ({ id: CAMPAIGN, ...p }));
  listCampaigns.mockResolvedValue({ campaigns: [], total: 0, page: 1, totalPages: 0 });
  previewBrandChangeImpact.mockResolvedValue(impact());
});

describe('create requires a brand', () => {
  const admin = { sub: 'admin-1' } as Request['admin'];

  it('answers 400 with a clear message when no brand is given and none resolves', async () => {
    const r = spyRes();
    await handleCreateCampaign(req({ body: { name: 'Q1 outreach', type: 'cold_outbound' }, admin }), r.res, next);
    expect(r.status).toBe(400);
    expect(r.payload).toMatchObject({ error: BRAND_REQUIRED_MESSAGE, error_class: 'ValidationError' });
    expect(createCampaign).not.toHaveBeenCalled();
  });

  it('answers 400 when a sender profile has no brand either', async () => {
    const r = spyRes();
    await handleCreateCampaign(req({ body: { name: 'n', type: 'cold_outbound', sender_profile_id: 'sp-1' }, admin }), r.res, next);
    expect(r.status).toBe(400);
    expect(createCampaign).not.toHaveBeenCalled();
  });

  it('creates when the brand resolves from a sender profile', async () => {
    resolveCampaignBrand.mockResolvedValueOnce({ brand_id: BRAND_A, tenant_id: 't-1', resolved_from: 'sender_profile' });
    const r = spyRes();
    await handleCreateCampaign(req({ body: { name: 'n', type: 'cold_outbound', sender_profile_id: 'sp-1' }, admin }), r.res, next);
    expect(r.status).toBe(201);
    expect(createCampaign.mock.calls[0][0]).toMatchObject({ brand_id: BRAND_A, tenant_id: 't-1' });
  });

  it('creates with an explicit brand', async () => {
    const r = spyRes();
    await handleCreateCampaign(req({ body: { name: 'n', type: 'alumni', brand_id: BRAND_B }, admin }), r.res, next);
    expect(r.status).toBe(201);
    expect(r.payload).toMatchObject({ brand_resolved_from: 'explicit' });
  });

  it('answers 400 for an unknown brand id (never written)', async () => {
    resolveCampaignBrand.mockRejectedValueOnce(new InvalidBrandError('nope'));
    const r = spyRes();
    await handleCreateCampaign(req({ body: { name: 'n', type: 'alumni', brand_id: 'nope' }, admin }), r.res, next);
    expect(r.status).toBe(400);
    expect(createCampaign).not.toHaveBeenCalled();
  });
});

describe('list brand filter', () => {
  it('passes a brand id through to the service', async () => {
    const r = spyRes();
    await handleListCampaigns(req({ query: { brand: BRAND_A, status: 'active' } }), r.res, next);
    expect(listCampaigns).toHaveBeenCalledWith(expect.objectContaining({ brand: BRAND_A, status: 'active' }));
  });

  it('passes "none" through for unbranded campaigns', async () => {
    const r = spyRes();
    await handleListCampaigns(req({ query: { brand: 'none' } }), r.res, next);
    expect(listCampaigns).toHaveBeenCalledWith(expect.objectContaining({ brand: 'none' }));
  });

  it('answers 400 for a malformed brand filter and does not query', async () => {
    const r = spyRes();
    await handleListCampaigns(req({ query: { brand: 'not-a-uuid' } }), r.res, next);
    expect(r.status).toBe(400);
    expect(listCampaigns).not.toHaveBeenCalled();
  });

  it('leaves brand unset when no filter is given', async () => {
    const r = spyRes();
    await handleListCampaigns(req({ query: {} }), r.res, next);
    expect(listCampaigns.mock.calls[0][0].brand).toBeUndefined();
  });
});

describe('brand-change guard on update', () => {
  const patch = (body: Record<string, unknown>) => req({ params: { id: CAMPAIGN } as Request['params'], body });

  it('saves when the change would cancel 0 queued sends', async () => {
    const r = spyRes();
    await handleUpdateCampaign(patch({ brand_id: BRAND_B }), r.res, next);
    expect(r.status).toBe(200);
    expect(updateCampaign).toHaveBeenCalledWith(CAMPAIGN, expect.objectContaining({ brand_id: BRAND_B, tenant_id: 't-1' }));
    // Evaluated under the NEW brand.
    expect(previewBrandChangeImpact).toHaveBeenCalledWith(CAMPAIGN, { brand_id: BRAND_B, tenant_id: 't-1' });
  });

  it('answers 409 with the count when the change would cancel sends, and saves nothing', async () => {
    previewBrandChangeImpact.mockResolvedValue(impact({ queued_sends: 12, blocked_sends: 7 }));
    const r = spyRes();
    await handleUpdateCampaign(patch({ brand_id: BRAND_B }), r.res, next);
    expect(r.status).toBe(409);
    expect(r.payload).toMatchObject({ blocked_sends: 7, queued_sends: 12, error_class: 'BrandChangeWouldCancelSends' });
    expect(updateCampaign).not.toHaveBeenCalled();
  });

  it('boundary: exactly 1 blocked send is already a 409', async () => {
    previewBrandChangeImpact.mockResolvedValue(impact({ queued_sends: 1, blocked_sends: 1 }));
    const r = spyRes();
    await handleUpdateCampaign(patch({ brand_id: BRAND_B }), r.res, next);
    expect(r.status).toBe(409);
  });

  it('saves with confirm_brand_change=true, and never writes the confirm flag', async () => {
    previewBrandChangeImpact.mockResolvedValue(impact({ queued_sends: 12, blocked_sends: 7 }));
    const r = spyRes();
    await handleUpdateCampaign(patch({ brand_id: BRAND_B, confirm_brand_change: true }), r.res, next);
    expect(r.status).toBe(200);
    expect(updateCampaign.mock.calls[0][1]).not.toHaveProperty('confirm_brand_change');
  });

  it('a non-boolean confirm is a 400, not a confirmation', async () => {
    previewBrandChangeImpact.mockResolvedValue(impact({ blocked_sends: 3 }));
    const r = spyRes();
    await handleUpdateCampaign(patch({ brand_id: BRAND_B, confirm_brand_change: 'yes' }), r.res, next);
    expect(r.status).toBe(400);
    expect(updateCampaign).not.toHaveBeenCalled();
  });

  it('a malformed brand id is a 400 before any lookup', async () => {
    const r = spyRes();
    await handleUpdateCampaign(patch({ brand_id: 'colaberry-training' }), r.res, next);
    expect(r.status).toBe(400);
    expect(resolveCampaignBrand).not.toHaveBeenCalled();
    expect(updateCampaign).not.toHaveBeenCalled();
  });

  it('an unknown brand id is a 400 and is never written', async () => {
    resolveCampaignBrand.mockRejectedValueOnce(new InvalidBrandError(BRAND_B));
    const r = spyRes();
    await handleUpdateCampaign(patch({ brand_id: BRAND_B }), r.res, next);
    expect(r.status).toBe(400);
    expect(updateCampaign).not.toHaveBeenCalled();
  });

  it('idempotent: the same update twice ends in the same state (second is a no-op change)', async () => {
    const r1 = spyRes();
    await handleUpdateCampaign(patch({ brand_id: BRAND_B }), r1.res, next);
    // After the first save the campaign already has BRAND_B, so the guard sees no change.
    previewBrandChangeImpact.mockResolvedValue(impact({ current_brand_id: BRAND_B, unchanged: true, queued_sends: 5 }));
    const r2 = spyRes();
    await handleUpdateCampaign(patch({ brand_id: BRAND_B }), r2.res, next);
    expect([r1.status, r2.status]).toEqual([200, 200]);
    expect(updateCampaign.mock.calls[0][1]).toEqual(updateCampaign.mock.calls[1][1]);
  });

  it('an update with no brand fields skips the guard entirely', async () => {
    const r = spyRes();
    await handleUpdateCampaign(patch({ name: 'Renamed' }), r.res, next);
    expect(r.status).toBe(200);
    expect(previewBrandChangeImpact).not.toHaveBeenCalled();
  });

  it('a missing campaign is a 404', async () => {
    previewBrandChangeImpact.mockResolvedValue(null);
    const r = spyRes();
    await handleUpdateCampaign(patch({ brand_id: BRAND_B }), r.res, next);
    expect(r.status).toBe(404);
  });

  it('a guard failure is passed to the error handler and nothing is saved (fails closed)', async () => {
    previewBrandChangeImpact.mockRejectedValue(new Error('db down'));
    const r = spyRes();
    await handleUpdateCampaign(patch({ brand_id: BRAND_B }), r.res, next);
    expect(next).toHaveBeenCalledWith(expect.any(Error));
    expect(updateCampaign).not.toHaveBeenCalled();
  });
});

describe('brand-change preview endpoint (read-only)', () => {
  it('returns the impact for a valid request', async () => {
    previewBrandChangeImpact.mockResolvedValue(impact({ queued_sends: 4, blocked_sends: 2 }));
    const r = spyRes();
    await handleBrandChangePreview(req({ params: { id: CAMPAIGN } as Request['params'], body: { brand_id: BRAND_B } }), r.res, next);
    expect(r.status).toBe(200);
    expect(r.payload).toMatchObject({ impact: { blocked_sends: 2 } });
    expect(updateCampaign).not.toHaveBeenCalled();
  });

  it('accepts brand_id null (unsetting the brand)', async () => {
    const r = spyRes();
    await handleBrandChangePreview(req({ params: { id: CAMPAIGN } as Request['params'], body: { brand_id: null } }), r.res, next);
    expect(r.status).toBe(200);
    expect(previewBrandChangeImpact).toHaveBeenCalledWith(CAMPAIGN, { brand_id: null, tenant_id: null });
  });

  it('answers 400 for a bad campaign id, a bad brand id, or extra fields', async () => {
    for (const [params, body] of [
      [{ id: 'not-a-uuid' }, { brand_id: BRAND_B }],
      [{ id: CAMPAIGN }, { brand_id: 'x' }],
      [{ id: CAMPAIGN }, { brand_id: BRAND_B, confirm_brand_change: true }],
      [{ id: CAMPAIGN }, {}],
    ] as const) {
      const r = spyRes();
      await handleBrandChangePreview(req({ params: params as unknown as Request['params'], body }), r.res, next);
      expect(r.status).toBe(400);
    }
    expect(previewBrandChangeImpact).not.toHaveBeenCalled();
  });

  it('answers 404 for a campaign that does not exist', async () => {
    previewBrandChangeImpact.mockResolvedValue(null);
    const r = spyRes();
    await handleBrandChangePreview(req({ params: { id: CAMPAIGN } as Request['params'], body: { brand_id: BRAND_B } }), r.res, next);
    expect(r.status).toBe(404);
  });
});
