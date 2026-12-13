const offerModel = { create: jest.fn(), findOne: jest.fn(), findAll: jest.fn() };
const linkModel = { create: jest.fn(), findAll: jest.fn() };
jest.mock('../../../models/CommercialOffer', () => ({ __esModule: true, default: offerModel }));
jest.mock('../../../models/CommercialOfferServiceLink', () => ({ __esModule: true, default: linkModel }));

import {
  createOffer, updateOffer, listOffers, activateOffer, retireOffer, draftOffer,
  setOfferCapabilities, toSlug, toOfferDto, offersForServices,
  CommercialOfferNotFoundError, CommercialOfferSlugTakenError, ServicePricingError,
} from '../commercialOfferCatalog';

/**
 * The offer catalog's write rules.
 *
 * NO REAL PRICE APPEARS IN THIS FILE — the repo is public, and 888 / 7777 are obviously-fake stand-ins.
 *
 * Four behaviours carry the weight here, and each one is a thing that would be a production defect rather
 * than an inconvenience:
 *
 *   1. AN OFFER IS CREATED `draft`, whatever the caller asks for. A price typed into a form half-finished
 *      must not be quotable in the same request that first typed it.
 *   2. TENANT SCOPE IS ON EVERY READ AND WRITE. A missing `tenant_id` in a `where` clause is how one
 *      workspace edits another's price list, and it fails silently because the row is found.
 *   3. A REJECTED PATCH WRITES NOTHING. Validation happens on the merged values BEFORE a single field is
 *      assigned, so a bad edit cannot half-apply.
 *   4. UNTICKING A CAPABILITY RECORDS A REFUSAL, NOT A DELETION, and ticking one records a CONFIRMATION with
 *      the person's name. The whole value of the link table is the difference between those two.
 */
const TENANT = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const OTHER_TENANT = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const OFFER_ID = '11111111-1111-4111-8111-111111111111';
const CAP_A = '22222222-2222-4222-8222-222222222222';
const CAP_B = '33333333-3333-4333-8333-333333333333';

/** A stand-in for a Sequelize instance: plain fields plus a `save` that records that it was called. */
function row(fields: Record<string, unknown>): any {
  return { ...fields, save: jest.fn().mockResolvedValue(undefined) };
}

beforeEach(() => jest.clearAllMocks());

describe('toSlug', () => {
  it.each([
    ['Build With Us', 'build-with-us'],
    ['  Pilot  ', 'pilot'],
    ['Deploy / Self-host', 'deploy-self-host'],
    ['AI & Data', 'ai-data'],
  ])('%s -> %s', (input, want) => {
    expect(toSlug(input)).toBe(want);
  });

  it('returns null for input that normalizes to nothing, rather than an empty key', () => {
    expect(toSlug('---')).toBeNull();
    expect(toSlug('')).toBeNull();
    expect(toSlug(undefined)).toBeNull();
  });
});

describe('createOffer', () => {
  it('creates the offer as `draft`, scoped to the tenant, with the slug derived from the name', async () => {
    offerModel.findOne.mockResolvedValue(null);
    offerModel.create.mockImplementation(async (v: any) => row({ ...v, id: OFFER_ID }));
    const out = await createOffer({ tenantId: TENANT, name: 'Pilot', createdBy: 'ali', priceMonthly: 888, priceUnit: 'month' });
    const written = offerModel.create.mock.calls[0][0];
    expect(written.status).toBe('draft');
    expect(written.tenant_id).toBe(TENANT);
    expect(written.slug).toBe('pilot');
    expect(written.price_monthly).toBe(888);
    expect(out.status).toBe('draft');
  });

  it('checks for a clash WITHIN THE TENANT, not globally', async () => {
    offerModel.findOne.mockResolvedValue(null);
    offerModel.create.mockImplementation(async (v: any) => row({ ...v, id: OFFER_ID }));
    await createOffer({ tenantId: TENANT, name: 'Pilot', createdBy: 'ali' });
    expect(offerModel.findOne).toHaveBeenCalledWith({ where: { tenant_id: TENANT, slug: 'pilot' } });
  });

  it('refuses a slug already taken, before writing anything', async () => {
    offerModel.findOne.mockResolvedValue(row({ id: 'other', slug: 'pilot' }));
    await expect(createOffer({ tenantId: TENANT, name: 'Pilot', createdBy: 'ali' })).rejects.toThrow(CommercialOfferSlugTakenError);
    expect(offerModel.create).not.toHaveBeenCalled();
  });

  it('turns the unique index losing a race into the same clear error, not a 500', async () => {
    offerModel.findOne.mockResolvedValue(null);
    offerModel.create.mockRejectedValue(Object.assign(new Error('duplicate key'), { name: 'SequelizeUniqueConstraintError' }));
    await expect(createOffer({ tenantId: TENANT, name: 'Pilot', createdBy: 'ali' })).rejects.toThrow(CommercialOfferSlugTakenError);
  });

  it('lets any other database error through, so a real fault is not disguised as a name clash', async () => {
    offerModel.findOne.mockResolvedValue(null);
    offerModel.create.mockRejectedValue(Object.assign(new Error('connection reset'), { name: 'SequelizeConnectionError' }));
    await expect(createOffer({ tenantId: TENANT, name: 'Pilot', createdBy: 'ali' })).rejects.toThrow(/connection reset/);
  });

  it('rejects a bad price BEFORE writing, so nothing is persisted', async () => {
    offerModel.findOne.mockResolvedValue(null);
    await expect(createOffer({ tenantId: TENANT, name: 'Pilot', createdBy: 'ali', priceMonthly: 888 }))
      .rejects.toThrow(ServicePricingError);
    expect(offerModel.create).not.toHaveBeenCalled();
  });

  it('defaults an unknown kind to `plan` rather than storing it', async () => {
    offerModel.findOne.mockResolvedValue(null);
    offerModel.create.mockImplementation(async (v: any) => row({ ...v, id: OFFER_ID }));
    await createOffer({ tenantId: TENANT, name: 'X', createdBy: 'ali', kind: 'nonsense' as any });
    expect(offerModel.create.mock.calls[0][0].kind).toBe('plan');
  });
});

describe('updateOffer', () => {
  it('finds the offer scoped to the tenant, so another workspace\'s row is a 404', async () => {
    offerModel.findOne.mockResolvedValue(null);
    await expect(updateOffer({ tenantId: OTHER_TENANT, id: OFFER_ID, patch: { name: 'X' } }))
      .rejects.toThrow(CommercialOfferNotFoundError);
    expect(offerModel.findOne).toHaveBeenCalledWith({ where: { id: OFFER_ID, tenant_id: OTHER_TENANT } });
  });

  it('writes NOTHING when the merged pricing is invalid', async () => {
    const r = row({ id: OFFER_ID, name: 'Pilot', slug: 'pilot', price_monthly: '888.00', price_unit: 'month' });
    offerModel.findOne.mockResolvedValue(r);
    await expect(updateOffer({ tenantId: TENANT, id: OFFER_ID, patch: { priceUnit: null } }))
      .rejects.toThrow(ServicePricingError);
    expect(r.save).not.toHaveBeenCalled();
    expect(r.name).toBe('Pilot');
  });

  it('does not re-validate stored pricing when the patch only renames', async () => {
    // A row stored in a state the current rules would reject must still be renameable, or a tightened rule
    // locks every existing row out of editing.
    const r = row({ id: OFFER_ID, name: 'Old', slug: 'old', price_monthly: '888.00', price_unit: null });
    offerModel.findOne.mockResolvedValue(r);
    const out = await updateOffer({ tenantId: TENANT, id: OFFER_ID, patch: { name: 'New' } });
    expect(r.save).toHaveBeenCalled();
    expect(out.name).toBe('New');
  });

  it('refuses a rename onto a slug another offer already holds', async () => {
    const r = row({ id: OFFER_ID, slug: 'pilot', name: 'Pilot' });
    offerModel.findOne.mockResolvedValueOnce(r).mockResolvedValueOnce(row({ id: 'other', slug: 'deploy' }));
    await expect(updateOffer({ tenantId: TENANT, id: OFFER_ID, patch: { slug: 'deploy' } }))
      .rejects.toThrow(CommercialOfferSlugTakenError);
    expect(r.save).not.toHaveBeenCalled();
  });

  it('leaves the slug alone when the patch repeats the one it already has', async () => {
    const r = row({ id: OFFER_ID, slug: 'pilot', name: 'Pilot' });
    offerModel.findOne.mockResolvedValue(r);
    await updateOffer({ tenantId: TENANT, id: OFFER_ID, patch: { slug: 'Pilot' } });
    expect(r.slug).toBe('pilot');
    // Only the initial lookup: no clash query, because the normalized slug did not change.
    expect(offerModel.findOne).toHaveBeenCalledTimes(1);
  });

  it('cannot change status, because publishing is its own call', async () => {
    const r = row({ id: OFFER_ID, slug: 'pilot', name: 'Pilot', status: 'draft' });
    offerModel.findOne.mockResolvedValue(r);
    await updateOffer({ tenantId: TENANT, id: OFFER_ID, patch: { status: 'active' } as any });
    expect(r.status).toBe('draft');
  });
});

describe('the status flips', () => {
  it.each([
    ['activateOffer', activateOffer, 'active'],
    ['retireOffer', retireOffer, 'retired'],
    ['draftOffer', draftOffer, 'draft'],
  ] as const)('%s sets %s and saves', async (_n, fn, want) => {
    const r = row({ id: OFFER_ID, slug: 's', name: 'n', status: 'draft' === want ? 'active' : 'draft' });
    offerModel.findOne.mockResolvedValue(r);
    const out = await fn({ tenantId: TENANT, id: OFFER_ID });
    expect(r.status).toBe(want);
    expect(r.save).toHaveBeenCalled();
    expect(out.status).toBe(want);
  });

  it('is idempotent: flipping to the status it already has writes nothing', async () => {
    const r = row({ id: OFFER_ID, slug: 's', name: 'n', status: 'active' });
    offerModel.findOne.mockResolvedValue(r);
    await activateOffer({ tenantId: TENANT, id: OFFER_ID });
    expect(r.save).not.toHaveBeenCalled();
  });

  it('404s on an offer in another workspace', async () => {
    offerModel.findOne.mockResolvedValue(null);
    await expect(retireOffer({ tenantId: OTHER_TENANT, id: OFFER_ID })).rejects.toThrow(CommercialOfferNotFoundError);
  });
});

describe('listOffers', () => {
  it('defaults to every status, because an admin screen that hides drafts hides the work in progress', async () => {
    offerModel.findAll.mockResolvedValue([]);
    await listOffers({ tenantId: TENANT });
    expect(offerModel.findAll.mock.calls[0][0].where).toEqual({ tenant_id: TENANT });
  });

  it('filters when asked, and always scopes to the tenant', async () => {
    offerModel.findAll.mockResolvedValue([]);
    await listOffers({ tenantId: TENANT, status: 'active' });
    expect(offerModel.findAll.mock.calls[0][0].where).toEqual({ tenant_id: TENANT, status: 'active' });
  });

  it('orders by ladder position then newest', async () => {
    offerModel.findAll.mockResolvedValue([]);
    await listOffers({ tenantId: TENANT });
    expect(offerModel.findAll.mock.calls[0][0].order).toEqual([['ladder_rank', 'ASC'], ['created_at', 'DESC']]);
  });
});

describe('toOfferDto', () => {
  it('exposes money as numbers, never the NUMERIC strings pg returns', async () => {
    const dto = toOfferDto({
      id: OFFER_ID, slug: 'pilot', name: 'Pilot', kind: 'plan', status: 'draft',
      price_monthly: '888.00', deposit_usd: '7777.00', price_unit: 'month',
    });
    expect(dto.priceMonthly).toBe(888);
    expect(dto.deposit).toBe(7777);
    expect(dto.priceUnit).toBe('month');
  });

  it('does not leak the tenant id to the browser', () => {
    const dto = toOfferDto({ id: OFFER_ID, slug: 's', name: 'n', kind: 'plan', status: 'draft', tenant_id: TENANT });
    expect(Object.keys(dto)).not.toContain('tenant_id');
    expect(JSON.stringify(dto)).not.toContain(TENANT);
  });
});

describe('setOfferCapabilities — a person\'s decision, recorded as one', () => {
  it('writes a NEW tick as `confirmed`, with the person and the time', async () => {
    offerModel.findOne.mockResolvedValue(row({ id: OFFER_ID }));
    linkModel.findAll.mockResolvedValueOnce([]).mockResolvedValueOnce([]);
    linkModel.create.mockResolvedValue(row({}));
    await setOfferCapabilities({ tenantId: TENANT, id: OFFER_ID, serviceOfferingIds: [CAP_A], decidedBy: 'ali' });
    const written = linkModel.create.mock.calls[0][0];
    expect(written).toMatchObject({ offer_id: OFFER_ID, service_offering_id: CAP_A, state: 'confirmed', decided_by: 'ali' });
    expect(written.decided_at).toBeInstanceOf(Date);
  });

  it('marks an UNTICKED capability `rejected` rather than deleting the row', async () => {
    const existing = row({ service_offering_id: CAP_B, state: 'confirmed' });
    offerModel.findOne.mockResolvedValue(row({ id: OFFER_ID }));
    linkModel.findAll.mockResolvedValueOnce([existing]).mockResolvedValueOnce([existing]);
    await setOfferCapabilities({ tenantId: TENANT, id: OFFER_ID, serviceOfferingIds: [], decidedBy: 'ali' });
    expect(existing.state).toBe('rejected');
    expect(existing.decided_by).toBe('ali');
    expect(existing.save).toHaveBeenCalled();
  });

  it('revives a previously rejected mapping when the person ticks it again', async () => {
    const existing = row({ service_offering_id: CAP_A, state: 'rejected' });
    offerModel.findOne.mockResolvedValue(row({ id: OFFER_ID }));
    linkModel.findAll.mockResolvedValueOnce([existing]).mockResolvedValueOnce([existing]);
    await setOfferCapabilities({ tenantId: TENANT, id: OFFER_ID, serviceOfferingIds: [CAP_A], decidedBy: 'ali' });
    expect(existing.state).toBe('confirmed');
    expect(linkModel.create).not.toHaveBeenCalled();
  });

  it('is idempotent: re-sending the same set writes nothing and creates nothing', async () => {
    const existing = row({ service_offering_id: CAP_A, state: 'confirmed' });
    offerModel.findOne.mockResolvedValue(row({ id: OFFER_ID }));
    linkModel.findAll.mockResolvedValueOnce([existing]).mockResolvedValueOnce([existing]);
    await setOfferCapabilities({ tenantId: TENANT, id: OFFER_ID, serviceOfferingIds: [CAP_A], decidedBy: 'ali' });
    expect(existing.save).not.toHaveBeenCalled();
    expect(linkModel.create).not.toHaveBeenCalled();
  });

  it('de-duplicates a repeated id, so one tick cannot become two rows', async () => {
    offerModel.findOne.mockResolvedValue(row({ id: OFFER_ID }));
    linkModel.findAll.mockResolvedValueOnce([]).mockResolvedValueOnce([]);
    linkModel.create.mockResolvedValue(row({}));
    await setOfferCapabilities({ tenantId: TENANT, id: OFFER_ID, serviceOfferingIds: [CAP_A, CAP_A], decidedBy: 'ali' });
    expect(linkModel.create).toHaveBeenCalledTimes(1);
  });

  it('404s on an offer in another workspace, before touching any link', async () => {
    offerModel.findOne.mockResolvedValue(null);
    await expect(setOfferCapabilities({ tenantId: OTHER_TENANT, id: OFFER_ID, serviceOfferingIds: [CAP_A], decidedBy: 'ali' }))
      .rejects.toThrow(CommercialOfferNotFoundError);
    expect(linkModel.create).not.toHaveBeenCalled();
    expect(linkModel.findAll).not.toHaveBeenCalled();
  });

  it('never writes `suggested`: nothing a person does here produces an unreviewed mapping', async () => {
    offerModel.findOne.mockResolvedValue(row({ id: OFFER_ID }));
    linkModel.findAll.mockResolvedValueOnce([]).mockResolvedValueOnce([]);
    linkModel.create.mockResolvedValue(row({}));
    await setOfferCapabilities({ tenantId: TENANT, id: OFFER_ID, serviceOfferingIds: [CAP_A, CAP_B], decidedBy: 'ali' });
    for (const call of linkModel.create.mock.calls) expect(call[0].state).not.toBe('suggested');
  });
});

/**
 * offersForServices - the one read C0.7 phase 3 added, and the only path by which a price reaches a proposal.
 *
 * Three filters carry the weight, and each one is a wrong quote if it is missing:
 *   1. ACTIVE ONLY. A draft price is one somebody is still typing; a retired one is withdrawn.
 *   2. CONFIRMED LINKS ONLY. `suggested` is a machine's guess and `rejected` is a mapping already judged wrong.
 *   3. TENANT ON THE OFFER QUERY. A link row carries no tenant, so without it a confirmed link into another
 *      workspace's price list would price this workspace's proposal.
 */
describe('offersForServices', () => {
  it('asks only for confirmed links on the capabilities given, and scopes offers to the tenant and active', async () => {
    linkModel.findAll.mockResolvedValue([row({ offer_id: OFFER_ID }), row({ offer_id: OFFER_ID })]);
    offerModel.findAll.mockResolvedValue([row({
      id: OFFER_ID, slug: 'fake-plan', name: 'Fake Plan', kind: 'plan',
      price_monthly: '7777.00', price_once: null, deposit_usd: '333.00', price_unit: 'month', term_months: 6,
      delivery_hours_monthly: '40.00', ladder_rank: 1, tenant_id: TENANT,
    })]);

    const out = await offersForServices({ tenantId: TENANT, serviceIds: [CAP_A, CAP_B] });

    expect(linkModel.findAll).toHaveBeenCalledWith({
      where: { service_offering_id: [CAP_A, CAP_B], state: 'confirmed' },
      attributes: ['offer_id'],
    });
    expect(offerModel.findAll).toHaveBeenCalledWith({
      where: { id: [OFFER_ID], tenant_id: TENANT, status: 'active' },
      order: [['ladder_rank', 'ASC'], ['name', 'ASC']],
    });
    // Money as numbers, and nothing internal carried through to the drafter.
    expect(out).toEqual([{
      id: OFFER_ID, slug: 'fake-plan', name: 'Fake Plan', kind: 'plan',
      priceMonthly: 7777, priceOnce: null, deposit: 333, priceUnit: 'month', termMonths: 6,
    }]);
  });

  it('de-duplicates the offer ids two links on the same offer produce', async () => {
    linkModel.findAll.mockResolvedValue([row({ offer_id: OFFER_ID }), row({ offer_id: OFFER_ID })]);
    offerModel.findAll.mockResolvedValue([]);
    await offersForServices({ tenantId: TENANT, serviceIds: [CAP_A, CAP_B] });
    expect(offerModel.findAll.mock.calls[0][0].where.id).toEqual([OFFER_ID]);
  });

  it('touches the database for neither query when no capability was matched', async () => {
    expect(await offersForServices({ tenantId: TENANT, serviceIds: [] })).toEqual([]);
    expect(linkModel.findAll).not.toHaveBeenCalled();
    expect(offerModel.findAll).not.toHaveBeenCalled();
  });

  it('does not query offers at all when no link is confirmed', async () => {
    linkModel.findAll.mockResolvedValue([]);
    expect(await offersForServices({ tenantId: TENANT, serviceIds: [CAP_A] })).toEqual([]);
    expect(offerModel.findAll).not.toHaveBeenCalled();
  });

  it('drops blank and non-string capability ids rather than sending them to pg', async () => {
    linkModel.findAll.mockResolvedValue([]);
    await offersForServices({ tenantId: TENANT, serviceIds: [CAP_A, '', '   ', CAP_A, null as unknown as string] });
    expect(linkModel.findAll.mock.calls[0][0].where.service_offering_id).toEqual([CAP_A]);
  });

  it('reads a Sequelize instance through get(), not off the instance', async () => {
    linkModel.findAll.mockResolvedValue([row({ offer_id: OFFER_ID })]);
    offerModel.findAll.mockResolvedValue([{
      get: () => ({ id: OFFER_ID, slug: 'fake-audit', name: 'Fake Audit', kind: 'add_on', price_once: '9999.00' }),
    }]);
    const out = await offersForServices({ tenantId: TENANT, serviceIds: [CAP_A] });
    expect(out[0].priceOnce).toBe(9999);
    expect(out[0].name).toBe('Fake Audit');
  });
});

/**
 * claim_key, C0.7 phase 4. The column existed from phase one and was not writable, so it was null forever.
 * Making it writable is only safe if it is a REFERENCE: an offer naming a claim that does not exist resolves to
 * nothing the moment a read path is added, and an offer naming a withdrawn price points at a figure the
 * registry says may never be published again.
 */
describe('claim_key is a validated reference, not free text', () => {
  it('stores a publishable pricing claim on create', async () => {
    offerModel.findOne.mockResolvedValue(null);
    offerModel.create.mockImplementation(async (v: any) => row(v));
    await createOffer({ tenantId: TENANT, name: 'Fake Plan', claimKey: 'pricing.aiPilot', createdBy: 'ali@colaberry.com' });
    expect(offerModel.create.mock.calls[0][0].claim_key).toBe('pricing.aiPilot');
  });

  it('stores null when no claim is named, rather than an empty string', async () => {
    offerModel.findOne.mockResolvedValue(null);
    offerModel.create.mockImplementation(async (v: any) => row(v));
    await createOffer({ tenantId: TENANT, name: 'Fake Plan', claimKey: '  ', createdBy: 'ali@colaberry.com' });
    expect(offerModel.create.mock.calls[0][0].claim_key).toBeNull();
  });

  it('refuses a withdrawn claim on create, and writes nothing', async () => {
    offerModel.findOne.mockResolvedValue(null);
    await expect(createOffer({
      tenantId: TENANT, name: 'Fake Plan', claimKey: 'pricing.retired.4500', createdBy: 'ali@colaberry.com',
    })).rejects.toThrow(ServicePricingError);
    expect(offerModel.create).not.toHaveBeenCalled();
  });

  it('refuses a claim that is not in the registry on create', async () => {
    offerModel.findOne.mockResolvedValue(null);
    await expect(createOffer({
      tenantId: TENANT, name: 'Fake Plan', claimKey: 'pricing.pilot', createdBy: 'ali@colaberry.com',
    })).rejects.toThrow(/not a publishable pricing claim/i);
    expect(offerModel.create).not.toHaveBeenCalled();
  });

  it('updates the claim on patch', async () => {
    const existing = row({ id: OFFER_ID, tenant_id: TENANT, slug: 'fake-plan', name: 'Fake Plan', claim_key: null });
    offerModel.findOne.mockResolvedValue(existing);
    await updateOffer({ tenantId: TENANT, id: OFFER_ID, patch: { claimKey: 'pricing.team' } });
    expect(existing.claim_key).toBe('pricing.team');
    expect(existing.save).toHaveBeenCalled();
  });

  it('clears the claim when the patch sends null', async () => {
    const existing = row({ id: OFFER_ID, tenant_id: TENANT, slug: 'fake-plan', name: 'Fake Plan', claim_key: 'pricing.team' });
    offerModel.findOne.mockResolvedValue(existing);
    await updateOffer({ tenantId: TENANT, id: OFFER_ID, patch: { claimKey: null } });
    expect(existing.claim_key).toBeNull();
  });

  it('leaves the claim alone when the patch omits it', async () => {
    const existing = row({ id: OFFER_ID, tenant_id: TENANT, slug: 'fake-plan', name: 'Fake Plan', claim_key: 'pricing.team' });
    offerModel.findOne.mockResolvedValue(existing);
    await updateOffer({ tenantId: TENANT, id: OFFER_ID, patch: { summary: 'edited' } });
    expect(existing.claim_key).toBe('pricing.team');
  });

  /** The phase-two invariant, extended: a refused claim key must not leave an earlier field assigned. */
  it('a patch refused for its claim key writes nothing and changes no other field', async () => {
    const existing = row({ id: OFFER_ID, tenant_id: TENANT, slug: 'fake-plan', name: 'Fake Plan', summary: 'before', claim_key: null });
    offerModel.findOne.mockResolvedValue(existing);
    await expect(updateOffer({
      tenantId: TENANT, id: OFFER_ID, patch: { summary: 'after', claimKey: 'pricing.repo.1788' },
    })).rejects.toThrow(ServicePricingError);
    expect(existing.summary).toBe('before');
    expect(existing.claim_key).toBeNull();
    expect(existing.save).not.toHaveBeenCalled();
  });

  it('exposes the stored claim to the browser as claimKey', () => {
    expect(toOfferDto({ id: OFFER_ID, claim_key: 'pricing.aiPilot' }).claimKey).toBe('pricing.aiPilot');
    expect(toOfferDto({ id: OFFER_ID, claim_key: null }).claimKey).toBeNull();
  });
});
