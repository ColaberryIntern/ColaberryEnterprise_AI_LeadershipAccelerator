/**
 * The brand filter and brand summary on the admin campaign list.
 * Models are mocked: CI has no DATABASE_URL.
 */

jest.mock('../../models', () => ({ Brand: { findAll: jest.fn() } }));

import { Op } from 'sequelize';
import { Brand } from '../../models';
import { brandWhere, loadBrandSummaries } from '../campaignBrandListing';
import { CampaignListQuerySchema } from '../../schemas/campaignBrandSchema';

const findAll = (Brand as unknown as { findAll: jest.Mock }).findAll;
const UUID = '11111111-1111-4111-8111-111111111111';

beforeEach(() => jest.clearAllMocks());

describe('brandWhere', () => {
  it('narrows nothing when no brand filter is given', () => {
    expect(brandWhere(undefined)).toEqual({});
    expect(brandWhere('')).toEqual({});
  });

  it('matches only unbranded campaigns for "none"', () => {
    const where = brandWhere('none') as { brand_id: Record<symbol, unknown> };
    expect(where.brand_id[Op.is]).toBeNull();
  });

  it('matches exactly one brand for an id', () => {
    expect(brandWhere(UUID)).toEqual({ brand_id: UUID });
  });
});

describe('CampaignListQuerySchema (route boundary)', () => {
  it('accepts no brand, "none", and a UUID', () => {
    expect(CampaignListQuerySchema.safeParse({}).success).toBe(true);
    expect(CampaignListQuerySchema.safeParse({ brand: 'none' }).success).toBe(true);
    expect(CampaignListQuerySchema.safeParse({ brand: UUID }).success).toBe(true);
  });

  it('rejects a brand that is neither, instead of filtering to nothing', () => {
    expect(CampaignListQuerySchema.safeParse({ brand: 'colaberry-training' }).success).toBe(false);
    expect(CampaignListQuerySchema.safeParse({ brand: "x' OR 1=1 --" }).success).toBe(false);
  });

  it('coerces page and limit and enforces their bounds', () => {
    expect(CampaignListQuerySchema.parse({ page: '2', limit: '200' })).toMatchObject({ page: 2, limit: 200 });
    expect(CampaignListQuerySchema.safeParse({ limit: '0' }).success).toBe(false);
    expect(CampaignListQuerySchema.safeParse({ limit: '501' }).success).toBe(false);
  });
});

describe('loadBrandSummaries', () => {
  it('makes no query when the page has no branded campaigns', async () => {
    const out = await loadBrandSummaries([null, undefined, '']);
    expect(out.size).toBe(0);
    expect(findAll).not.toHaveBeenCalled();
  });

  it('looks up each distinct brand once and returns {id, slug, name, default_theme_key}', async () => {
    findAll.mockResolvedValue([{ id: 'b1', slug: 'colaberry-training', name: 'Colaberry Training', default_theme_key: 'training', tenant_id: 't' }]);
    const out = await loadBrandSummaries(['b1', 'b1', null]);
    expect(findAll).toHaveBeenCalledTimes(1);
    expect(findAll.mock.calls[0][0].where.id[Op.in]).toEqual(['b1']);
    expect(out.get('b1')).toEqual({ id: 'b1', slug: 'colaberry-training', name: 'Colaberry Training', default_theme_key: 'training' });
  });
});
