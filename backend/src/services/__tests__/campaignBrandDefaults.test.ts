/**
 * Service-created campaigns get an explicit brand, resolved by SLUG:
 *   - "Build Cold Campaign" (B2B)        -> colaberry-enterprise
 *   - alumni champion + re-engagement    -> colaberry-training
 *   - alumni referrals                   -> colaberry-training
 * Models and collaborators are mocked; no database is touched.
 */

const brandFindOne = jest.fn();
const campaignFindOne = jest.fn();
const seqFindOne = jest.fn();
const createCampaign = jest.fn();

jest.mock('../../models', () => ({
  Brand: { findOne: (...a: unknown[]) => brandFindOne(...a) },
  Campaign: { findOne: (...a: unknown[]) => campaignFindOne(...a) },
  FollowUpSequence: { findOne: (...a: unknown[]) => seqFindOne(...a) },
  CampaignLead: { findOne: jest.fn().mockResolvedValue(null), create: jest.fn(), update: jest.fn() },
  Lead: { findAll: jest.fn().mockResolvedValue([]) },
  AdminUser: { findOne: jest.fn().mockResolvedValue({ id: 'admin-1' }) },
}));
jest.mock('../campaignService', () => ({
  createCampaign: (...a: unknown[]) => createCampaign(...a),
  enrollLeadsInCampaign: jest.fn(),
}));
jest.mock('../sequenceService', () => ({ createSequence: jest.fn().mockResolvedValue({ id: 'seq-1' }) }));
jest.mock('../alumniDataService', () => ({ importAlumniAsLeads: async () => ({ created: [], updated: [], skipped: 0, errors: [] }) }));
jest.mock('../autonomousRampService', () => ({ initializeRamp: jest.fn() }));
jest.mock('../icpProfileService', () => ({ createICPProfile: jest.fn(), searchApolloFromProfileBulk: jest.fn() }));
jest.mock('../apolloService', () => ({ importApolloResults: jest.fn() }));
jest.mock('../openaiInstrumented', () => ({ getInstrumentedOpenAI: jest.fn() }));
jest.mock('../settingsService', () => ({ getSetting: jest.fn() }));

import { CAMPAIGN_BRAND_SLUGS, resolveBrandBySlug } from '../campaignBrandDefaults';
import { buildColdCampaign } from '../campaignBuilderService';
import { seedAlumniCampaigns } from '../alumniCampaignService';
import { seedAlumniReferralCampaign } from '../alumniReferralCampaignService';

const BRANDS: Record<string, { id: string; tenant_id: string; status: string }> = {
  'colaberry-enterprise': { id: 'brand-enterprise', tenant_id: 'tenant-colaberry', status: 'active' },
  'colaberry-training': { id: 'brand-training', tenant_id: 'tenant-colaberry', status: 'active' },
};

function fakeCampaign(id: string) {
  const c: Record<string, unknown> = { id, status: 'draft', targeting_criteria: {} };
  c.update = jest.fn(async (p: Record<string, unknown>) => { Object.assign(c, p); });
  return c;
}

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(console, 'log').mockImplementation(() => undefined);
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  brandFindOne.mockImplementation(async ({ where }: { where: { slug: string } }) => BRANDS[where.slug] ?? null);
  campaignFindOne.mockResolvedValue(null);
  seqFindOne.mockResolvedValue({ id: 'seq-1' });
  let n = 0;
  createCampaign.mockImplementation(async () => fakeCampaign(`camp-${++n}`));
});

describe('resolveBrandBySlug', () => {
  it('resolves an active brand by slug, carrying its tenant', async () => {
    expect(await resolveBrandBySlug(CAMPAIGN_BRAND_SLUGS.B2C)).toEqual({
      brand_id: 'brand-training', tenant_id: 'tenant-colaberry', resolved_from: 'explicit',
    });
    expect(brandFindOne.mock.calls[0][0].where).toEqual({ slug: 'colaberry-training' });
  });

  it('returns unresolved (NULL) for a missing brand, logging instead of throwing', async () => {
    brandFindOne.mockResolvedValue(null);
    expect(await resolveBrandBySlug(CAMPAIGN_BRAND_SLUGS.B2B)).toMatchObject({ brand_id: null, resolved_from: 'none' });
    expect(console.warn).toHaveBeenCalledWith(expect.stringContaining('campaign_default_brand_missing'));
  });

  it('returns unresolved for an inactive brand', async () => {
    brandFindOne.mockResolvedValue({ id: 'x', tenant_id: 't', status: 'inactive' });
    expect((await resolveBrandBySlug(CAMPAIGN_BRAND_SLUGS.B2B)).brand_id).toBeNull();
  });

  it('returns unresolved on a lookup error so a boot-time seed cannot crash', async () => {
    brandFindOne.mockRejectedValue(new Error('relation "brands" does not exist'));
    expect((await resolveBrandBySlug(CAMPAIGN_BRAND_SLUGS.B2C)).brand_id).toBeNull();
    expect(console.warn).toHaveBeenCalledWith(expect.stringContaining('campaign_default_brand_lookup_failed'));
  });
});

describe('service create paths set an explicit brand', () => {
  it('Build Cold Campaign is B2B: colaberry-enterprise', async () => {
    await buildColdCampaign({ name: 'Q1 CIO outreach', icpProfiles: [], apolloImport: false, created_by: 'admin-1' });
    expect(createCampaign.mock.calls[0][0]).toMatchObject({ brand_id: 'brand-enterprise', tenant_id: 'tenant-colaberry' });
  });

  it('both alumni campaigns are B2C: colaberry-training', async () => {
    await seedAlumniCampaigns('admin-1');
    expect(createCampaign).toHaveBeenCalledTimes(2);
    for (const [params] of createCampaign.mock.calls) {
      expect(params).toMatchObject({ brand_id: 'brand-training', tenant_id: 'tenant-colaberry' });
    }
  });

  it('alumni referrals are B2C: colaberry-training', async () => {
    await seedAlumniReferralCampaign();
    expect(createCampaign.mock.calls[0][0]).toMatchObject({ brand_id: 'brand-training', tenant_id: 'tenant-colaberry' });
  });

  it('still creates (unbranded) when the brand is missing, rather than blocking the seed', async () => {
    brandFindOne.mockResolvedValue(null);
    await seedAlumniReferralCampaign();
    expect(createCampaign.mock.calls[0][0]).toMatchObject({ brand_id: null });
  });

  it('idempotent: an existing alumni campaign is not re-created or re-branded', async () => {
    campaignFindOne.mockResolvedValue(fakeCampaign('existing'));
    seqFindOne.mockResolvedValue({ id: 'seq-1', update: jest.fn() });
    await seedAlumniReferralCampaign();
    expect(createCampaign).not.toHaveBeenCalled();
    expect(brandFindOne).not.toHaveBeenCalled();
  });
});
