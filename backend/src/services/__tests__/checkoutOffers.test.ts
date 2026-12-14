/**
 * checkoutOffers: the transition-offer terms a checkout applies, the rule that the
 * $105 is only charged alongside the alumni 50%, and the paid notification.
 */
import { resolveTransitionTerms, appliedSurchargeCents, afterTransitionPaid, TransitionDeps } from '../billing/checkoutOffers';
import { ALUMNI_REASON } from '../alumniDiscountRules';
import { TRANSITION_OFFER_END_MS } from '../billing/transitionOffer';

const DEC_15 = Date.UTC(2026, 11, 15, 18);
const ENR = { id: 'e1', email: 'ada@x.io' };

const deps = (over: Partial<TransitionDeps> = {}): TransitionDeps => ({
  onList: jest.fn(async () => true),
  grantCredit: jest.fn(async () => ({ granted: true })),
  isGenuineAlumni: jest.fn(async () => false),
  ...over,
});

beforeEach(() => { jest.spyOn(console, 'error').mockImplementation(() => undefined); });
afterEach(() => jest.restoreAllMocks());

describe('resolveTransitionTerms', () => {
  it('offer link + on list: grants the 50% credit and owes $105', async () => {
    const d = deps();
    expect(await resolveTransitionTerms(ENR, 'annual', 'transition', DEC_15, d)).toEqual({ surchargeCents: 10500 });
    expect(d.grantCredit).toHaveBeenCalledWith('e1', DEC_15);
  });

  it('not on the list: nothing, even with the link', async () => {
    const d = deps({ onList: jest.fn(async () => false) });
    expect(await resolveTransitionTerms(ENR, 'annual', 'transition', DEC_15, d)).toEqual({ surchargeCents: 0 });
    expect(d.grantCredit).not.toHaveBeenCalled();
  });

  it('monthly plan or after the deadline: nothing, and no lookups', async () => {
    const d = deps();
    expect((await resolveTransitionTerms(ENR, 'monthly', 'transition', DEC_15, d)).surchargeCents).toBe(0);
    expect((await resolveTransitionTerms(ENR, 'annual', 'transition', TRANSITION_OFFER_END_MS, d)).surchargeCents).toBe(0);
    expect(d.onList).not.toHaveBeenCalled();
  });

  it('BREAK: abandoning the link and checking out plain still owes $105 (no half-price year alone)', async () => {
    const d = deps();
    expect(await resolveTransitionTerms(ENR, 'annual', null, DEC_15, d)).toEqual({ surchargeCents: 10500 });
    expect(d.grantCredit).not.toHaveBeenCalled(); // never grants without the link
  });

  it('a genuine alumnus on the list checking out without the link keeps the plain alumni price', async () => {
    const d = deps({ isGenuineAlumni: jest.fn(async () => true) });
    expect(await resolveTransitionTerms(ENR, 'annual', null, DEC_15, d)).toEqual({ surchargeCents: 0 });
  });

  it('BREAK: a failing lookup or grant falls back to no surcharge (never an overcharge)', async () => {
    const d1 = deps({ onList: jest.fn(async () => { throw new Error('db'); }) });
    expect((await resolveTransitionTerms(ENR, 'annual', 'transition', DEC_15, d1)).surchargeCents).toBe(0);
    const d2 = deps({ grantCredit: jest.fn(async () => { throw new Error('db'); }) });
    expect((await resolveTransitionTerms(ENR, 'annual', 'transition', DEC_15, d2)).surchargeCents).toBe(0);
  });
});

describe('appliedSurchargeCents', () => {
  const rows = [{ id: 'a', reason: ALUMNI_REASON }, { id: 'f', reason: 'open_house_flash_annual' }];
  it('charges the $105 only when the alumni credit row is applied', () => {
    expect(appliedSurchargeCents({ surchargeCents: 10500 }, rows, ['a'])).toBe(10500);
    expect(appliedSurchargeCents({ surchargeCents: 10500 }, rows, ['f'])).toBe(0);
    expect(appliedSurchargeCents({ surchargeCents: 10500 }, rows, [])).toBe(0);
    expect(appliedSurchargeCents({ surchargeCents: 0 }, rows, ['a'])).toBe(0);
  });
});

describe('afterTransitionPaid', () => {
  const sub = { enrollment_id: 'e1', payment_ref: 'SUB-e1-x', amount_cents: 178800, applied_credit_cents: 89400, surcharge_cents: 10500 };
  it('skips a normal subscription', async () => {
    expect(await afterTransitionPaid({ ...sub, surcharge_cents: 0 }, null)).toBe('skipped');
  });
});
