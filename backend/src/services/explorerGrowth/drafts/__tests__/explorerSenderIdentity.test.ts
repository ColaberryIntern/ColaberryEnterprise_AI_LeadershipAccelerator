const resolveExplorerBrandContext = jest.fn();
const getBrandRole = jest.fn();

jest.mock('../../../explorerIdentity', () => ({ resolveExplorerBrandContext }));
jest.mock('../../../growthJourney/brandRoleService', () => ({ getBrandRole }));

import {
  IDENTITY_TTL_MS,
  resetExplorerSenderIdentityCache,
  resolveExplorerSenderIdentity,
} from '../explorerSenderIdentity';

/**
 * Who Maya signs as, resolved from the brand.
 *
 * Every failure path is asserted to return TWO NULLS rather than a partial answer, because the
 * wrapper reads two nulls as "keep doing what you did before". A resolver that returned a blank
 * title on a database blip would print an empty styled line in a real person's inbox, and one
 * that threw would take the drafting run down over a condition the system has tolerated since
 * the day it shipped.
 */

/** Colaberry Training, as production holds it on 2026-12-05 (ids are not secrets). */
const TRAINING = {
  tenantId: '11111111-1111-1111-1111-111111111111',
  brandId: '10ebfb01-dc51-450d-bbef-a2c10e42efa8',
  brandName: 'Colaberry Training',
  publicUrl: 'https://training.colaberry.com',
};

beforeEach(() => {
  resolveExplorerBrandContext.mockReset();
  getBrandRole.mockReset();
  resetExplorerSenderIdentityCache();
});

describe('the resolved identity', () => {
  it('takes the role Ali set and the brand site', () => {
    resolveExplorerBrandContext.mockResolvedValue(TRAINING);
    getBrandRole.mockResolvedValue({
      status: 'set',
      brand_id: TRAINING.brandId,
      role: { title: 'Business Development Manager', description: 'd', updated_at: '2026-12-05T00:00:00Z' },
      source: 'stored',
    });
    return expect(resolveExplorerSenderIdentity()).resolves.toEqual({
      title: 'Business Development Manager',
      siteUrl: 'https://training.colaberry.com',
    });
  });

  it('takes the kind default when nobody has set one', async () => {
    // Measured on production 2026-12-05: no brand has ever had a role written, so this is the
    // path every Explorer email actually takes on the day this ships.
    resolveExplorerBrandContext.mockResolvedValue(TRAINING);
    getBrandRole.mockResolvedValue({
      status: 'default',
      brand_id: TRAINING.brandId,
      role: { title: 'Enrollment Specialist', description: 'd', updated_at: null },
      source: 'kind_default',
      kind: 'learner',
    });
    await expect(resolveExplorerSenderIdentity()).resolves.toEqual({
      title: 'Enrollment Specialist',
      siteUrl: 'https://training.colaberry.com',
    });
  });
});

describe('every way it can fail returns two nulls', () => {
  it('when the brand cannot be resolved, and does not even ask for a role', async () => {
    resolveExplorerBrandContext.mockResolvedValue(null);
    await expect(resolveExplorerSenderIdentity()).resolves.toEqual({ title: null, siteUrl: null });
    expect(getBrandRole).not.toHaveBeenCalled();
  });

  it('when the brand has no journey programme, so there is nowhere to store a role', async () => {
    // Refactored.ai, AI Workforce Designer, Trust Before Intelligence and World of Taxonomy are
    // all in this state on production. The site still comes through; only the title is absent.
    resolveExplorerBrandContext.mockResolvedValue({ ...TRAINING, publicUrl: 'https://refactored.ai' });
    getBrandRole.mockResolvedValue({ status: 'no_programme', brand_id: TRAINING.brandId, role: null });
    await expect(resolveExplorerSenderIdentity()).resolves.toEqual({
      title: null,
      siteUrl: 'https://refactored.ai',
    });
  });

  it('when the brand carries more than one programme, rather than picking one', async () => {
    resolveExplorerBrandContext.mockResolvedValue(TRAINING);
    getBrandRole.mockResolvedValue({ status: 'ambiguous_programme', brand_id: TRAINING.brandId, role: null });
    await expect(resolveExplorerSenderIdentity()).resolves.toEqual({
      title: null,
      siteUrl: 'https://training.colaberry.com',
    });
  });

  it('when the role lookup throws, without propagating', async () => {
    resolveExplorerBrandContext.mockResolvedValue(TRAINING);
    getBrandRole.mockRejectedValue(new Error('connection terminated'));
    await expect(resolveExplorerSenderIdentity()).resolves.toEqual({ title: null, siteUrl: null });
  });

  it('when the brand lookup throws, without propagating', async () => {
    resolveExplorerBrandContext.mockRejectedValue(new Error('connection terminated'));
    await expect(resolveExplorerSenderIdentity()).resolves.toEqual({ title: null, siteUrl: null });
  });

  it('when a stored title is blank, treating it as absent rather than printing a gap', async () => {
    resolveExplorerBrandContext.mockResolvedValue(TRAINING);
    getBrandRole.mockResolvedValue({
      status: 'set',
      brand_id: TRAINING.brandId,
      role: { title: '   ', description: 'd', updated_at: null },
      source: 'stored',
    });
    await expect(resolveExplorerSenderIdentity()).resolves.toEqual({
      title: null,
      siteUrl: 'https://training.colaberry.com',
    });
  });

  it('and the brand site is null when the column is empty', async () => {
    resolveExplorerBrandContext.mockResolvedValue({ ...TRAINING, publicUrl: null });
    getBrandRole.mockResolvedValue({
      status: 'default',
      brand_id: TRAINING.brandId,
      role: { title: 'Enrollment Specialist', description: 'd', updated_at: null },
      source: 'kind_default',
      kind: 'learner',
    });
    await expect(resolveExplorerSenderIdentity()).resolves.toEqual({
      title: 'Enrollment Specialist',
      siteUrl: null,
    });
  });
});

describe('the cache is short, so an edit actually appears', () => {
  const ok = (title: string) => ({
    status: 'set' as const,
    brand_id: TRAINING.brandId,
    role: { title, description: 'd', updated_at: null },
    source: 'stored' as const,
  });

  it('answers a drafting batch from one lookup', async () => {
    resolveExplorerBrandContext.mockResolvedValue(TRAINING);
    getBrandRole.mockResolvedValue(ok('Enrollment Specialist'));
    // Roughly a thousand drafts render in one batch. Resolving per draft would be two thousand
    // queries to answer a question whose answer is the same all day.
    for (let i = 0; i < 50; i += 1) await resolveExplorerSenderIdentity(1_000);
    expect(getBrandRole).toHaveBeenCalledTimes(1);
  });

  it('picks up a change once the TTL has passed', async () => {
    resolveExplorerBrandContext.mockResolvedValue(TRAINING);
    getBrandRole.mockResolvedValueOnce(ok('Enrollment Specialist'));
    await expect(resolveExplorerSenderIdentity(1_000)).resolves.toMatchObject({ title: 'Enrollment Specialist' });

    // Ali edits the role on the panel.
    getBrandRole.mockResolvedValueOnce(ok('Business Development Manager'));
    await expect(resolveExplorerSenderIdentity(1_000 + IDENTITY_TTL_MS + 1)).resolves.toMatchObject({
      title: 'Business Development Manager',
    });
    expect(getBrandRole).toHaveBeenCalledTimes(2);
  });

  it('is a minute, not an hour: a role is operator state, not a brand id', async () => {
    expect(IDENTITY_TTL_MS).toBeLessThanOrEqual(60_000);
    expect(IDENTITY_TTL_MS).toBeGreaterThan(0);
  });

  it('never caches a failure, so one blip does not pin the signature all minute', async () => {
    resolveExplorerBrandContext.mockResolvedValueOnce(null);
    await expect(resolveExplorerSenderIdentity(1_000)).resolves.toEqual({ title: null, siteUrl: null });

    resolveExplorerBrandContext.mockResolvedValue(TRAINING);
    getBrandRole.mockResolvedValue(ok('Enrollment Specialist'));
    // Same instant, so a cached null would still be in force. It must not be.
    await expect(resolveExplorerSenderIdentity(1_000)).resolves.toMatchObject({ title: 'Enrollment Specialist' });
  });
});

describe('the From name an Explorer email shows in the inbox (Ali, 2026-12-23, option A)', () => {
  it('is "Maya at" the brand, for Colaberry Training', async () => {
    const { resolveExplorerFromName } = await import('../explorerSenderIdentity');
    resolveExplorerBrandContext.mockResolvedValue(TRAINING);
    await expect(resolveExplorerFromName()).resolves.toBe('Maya at Colaberry Training');
  });

  it('is null, keeping the old name, when the brand cannot be read', async () => {
    const { resolveExplorerFromName } = await import('../explorerSenderIdentity');
    resolveExplorerBrandContext.mockResolvedValue(null);
    await expect(resolveExplorerFromName()).resolves.toBeNull();
    resolveExplorerBrandContext.mockRejectedValue(new Error('db down'));
    await expect(resolveExplorerFromName()).resolves.toBeNull();
  });

  it('cannot break out of the From header', async () => {
    const { fromNameFor } = await import('../explorerSenderIdentity');
    expect(fromNameFor('Evil" <x@y.z>\r\nBcc: a@b.c')).toBe('Maya at Evil x@y.zBcc: a@b.c');
    expect(fromNameFor('   ')).toBeNull();
  });
});
