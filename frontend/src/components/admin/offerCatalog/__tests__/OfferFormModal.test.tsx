import React from 'react';
import { createRoot, Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';
import OfferFormModal, { emptyOfferForm, offerError, offerFormFrom, offerInputFrom, PUBLISHED_CLAIMS } from '../OfferFormModal';
import type { CommercialOffer } from '../../../../services/commercialOfferApi';

/**
 * The offer entry form. Every figure here is obviously fake (7777 / 888 / 111): the repo is public and real
 * prices live only in the database.
 *
 * Two behaviours are load-bearing:
 *   1. AN EDIT OMITS WHAT THE PERSON DID NOT TOUCH. ServiceFormModal records why: an edit opened from
 *      incomplete data would otherwise send `null` for every blank field and wipe a stored price that was
 *      never on screen.
 *   2. A RECURRING PRICE NEEDS A UNIT. The server rejects this on the merged row, so the form has to catch it
 *      first — "1,500" is not a price; "1,500 a month" is.
 */
const priced: CommercialOffer = {
  id: 'off-a', slug: 'pilot', name: 'Pilot', kind: 'plan', status: 'draft',
  priceMonthly: 888, priceUnit: 'month', deposit: 7777, priceOnce: null,
  termMonths: 6, deliveryHoursMonthly: 11, ladderRank: 2,
};

describe('offerFormFrom / offerInputFrom', () => {
  it('round-trips every stored field, LADDER POSITION INCLUDED', () => {
    const f = offerFormFrom(priced);
    expect(f).toMatchObject({
      name: 'Pilot', slug: 'pilot', kind: 'plan',
      priceMonthly: '888', priceUnit: 'month', deposit: '7777', termMonths: '6',
      deliveryHoursMonthly: '11', ladderRank: '2',
    });
    expect(offerInputFrom(f)).toMatchObject({
      priceMonthly: 888, priceUnit: 'month', deposit: 7777, termMonths: 6,
      deliveryHoursMonthly: 11, ladderRank: 2,
    });
  });

  it('a new offer with blank pricing sends nulls — not priced yet is a real state', () => {
    expect(offerInputFrom({ ...emptyOfferForm, name: 'X' })).toMatchObject({
      priceMonthly: null, priceUnit: null, priceOnce: null, deposit: null,
      termMonths: null, deliveryHoursMonthly: null, ladderRank: null,
    });
  });

  it('an edit omits every numeric field the person did not change, so a stored price is never wiped', () => {
    const initial = offerFormFrom(priced);
    const body = offerInputFrom({ ...initial, name: 'Renamed' }, initial);
    for (const k of ['priceMonthly', 'priceUnit', 'priceOnce', 'deposit', 'termMonths', 'deliveryHoursMonthly', 'ladderRank']) {
      expect(body).not.toHaveProperty(k);
    }
    expect(body.name).toBe('Renamed');
  });

  it('an edit that clears one field on purpose sends null for THAT field only', () => {
    const initial = offerFormFrom(priced);
    const body = offerInputFrom({ ...initial, deposit: '' }, initial);
    expect(body.deposit).toBeNull();
    expect(body).not.toHaveProperty('priceMonthly');
  });

  it('an edit opened WITHOUT stored pricing and changed nothing sends no pricing keys', () => {
    const initial = offerFormFrom({ id: 'off-b', slug: 'b', name: 'B', kind: 'plan', status: 'draft' });
    expect(offerInputFrom({ ...initial, name: 'B2' }, initial)).not.toHaveProperty('priceMonthly');
  });

  it('drops blank text fields rather than sending empty strings', () => {
    const body = offerInputFrom({ ...emptyOfferForm, name: '  Pilot  ' });
    expect(body.name).toBe('Pilot');
    expect(body.slug).toBeUndefined();
    expect(body.summary).toBeUndefined();
    expect(body.notes).toBeUndefined();
  });
});

describe('offerError (the client twin of the server rules)', () => {
  it.each([
    [{ priceMonthly: '888' }, /needs a unit/],
    [{ priceMonthly: '-1', priceUnit: 'month' as const }, /Recurring price/],
    [{ priceOnce: '-1' }, /One-time price/],
    [{ deposit: '-1' }, /Deposit/],
    [{ deliveryHoursMonthly: '-1' }, /Delivery hours/],
    [{ deliveryHoursMonthly: '5001' }, /5000 or fewer/],
    [{ termMonths: '0' }, /whole number of months/],
    [{ termMonths: '1.5' }, /whole number of months/],
    [{ termMonths: '121' }, /whole number of months/],
    [{ ladderRank: '0' }, /Ladder position/],
    [{ ladderRank: '1000' }, /Ladder position/],
  ])('%p is rejected', (patch, msg) => {
    expect(offerError({ ...emptyOfferForm, ...patch })).toMatch(msg);
  });

  it('accepts the shapes that are legitimate', () => {
    expect(offerError(emptyOfferForm)).toBeNull();
    // A deposit with no recurring price is a one-off, not an error.
    expect(offerError({ ...emptyOfferForm, deposit: '7777' })).toBeNull();
    // A one-time price needs no unit, because nothing recurs.
    expect(offerError({ ...emptyOfferForm, priceOnce: '7777' })).toBeNull();
    // Zero is a real price (a bundled add-on), distinct from blank.
    expect(offerError({ ...emptyOfferForm, priceMonthly: '0', priceUnit: 'month' })).toBeNull();
    expect(offerError({ ...emptyOfferForm, priceMonthly: '888', priceUnit: 'person', termMonths: '6', ladderRank: '3' })).toBeNull();
  });
});

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let container: HTMLDivElement;
let root: Root | null = null;
afterEach(() => {
  if (!root) return;
  act(() => { root?.unmount(); });
  container.remove();
  root = null;
});
/** Set a controlled input's value the way a person would: React listens for the native input event. */
function typeInto(id: string, value: string): void {
  const el = document.getElementById(id) as HTMLInputElement;
  const proto = el.tagName === 'SELECT' ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
  act(() => {
    setter?.call(el, value);
    el.dispatchEvent(new Event(el.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }));
  });
}

describe('OfferFormModal', () => {
  it('renders every field, blocks Save on a price with no unit, and saves once a unit is chosen', async () => {
    const onSave = jest.fn();
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => {
      root?.render(
        <OfferFormModal title="Add offer" initial={{ ...emptyOfferForm, name: 'Pilot' }} saving={false} onCancel={() => undefined} onSave={onSave} />,
      );
    });
    for (const id of [
      'offer-name', 'offer-kind', 'offer-rank', 'offer-summary', 'offer-slug', 'offer-price-monthly',
      'offer-price-unit', 'offer-deposit', 'offer-price-once', 'offer-term', 'offer-hours', 'offer-notes',
    ]) expect(document.getElementById(id)).not.toBeNull();

    // The unit list must agree with the capability catalog's, or an offer can be stored in a unit the
    // proposal drafter will not recognize.
    const units = Array.from((document.getElementById('offer-price-unit') as HTMLSelectElement).options).map((o) => o.value);
    expect(units.slice().sort()).toEqual(['', 'hour', 'month', 'person', 'project']);

    const save = Array.from(container.querySelectorAll('button')).find((b) => /save offer/i.test(b.textContent ?? '')) as HTMLButtonElement;
    expect(save.disabled).toBe(false);

    typeInto('offer-price-monthly', '888');
    expect(document.getElementById('offer-form-error')?.textContent).toMatch(/needs a unit/);
    expect(save.disabled).toBe(true);

    typeInto('offer-price-unit', 'month');
    expect(document.getElementById('offer-form-error')).toBeNull();
    expect(save.disabled).toBe(false);

    act(() => { save.click(); });
    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onSave.mock.calls[0][0]).toMatchObject({ name: 'Pilot', priceMonthly: '888', priceUnit: 'month' });
  });

  it('will not save a nameless offer', async () => {
    const onSave = jest.fn();
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => {
      root?.render(<OfferFormModal title="Add offer" initial={emptyOfferForm} saving={false} onCancel={() => undefined} onSave={onSave} />);
    });
    const save = Array.from(container.querySelectorAll('button')).find((b) => /save offer/i.test(b.textContent ?? '')) as HTMLButtonElement;
    expect(save.disabled).toBe(true);
  });
});

/**
 * "Published as", C0.7 phase 4. The options are DERIVED from the claims registry, which is the point: a
 * withdrawn price cannot be offered here at all, and retiring a claim removes the option without anybody
 * editing this component.
 */
describe('the published-claim options come from the registry', () => {
  it('offers only pricing claims, and never a withdrawn one', () => {
    expect(PUBLISHED_CLAIMS.length).toBeGreaterThan(3);
    for (const c of PUBLISHED_CLAIMS) expect(c.key.startsWith('pricing.')).toBe(true);
    const keys = PUBLISHED_CLAIMS.map((c) => c.key);
    expect(keys).not.toContain('pricing.retired.4500');
    expect(keys).not.toContain('pricing.repo.1788');
    expect(keys).toContain('pricing.aiPilot');
  });

  it('carries the public wording beside the key, so the person picks by the figure they will see', () => {
    const pilot = PUBLISHED_CLAIMS.find((c) => c.key === 'pricing.aiPilot');
    expect(pilot?.wording).toMatch(/\$/);
  });

  it('round-trips the claim and defaults to not published', () => {
    expect(emptyOfferForm.claimKey).toBe('');
    expect(offerInputFrom({ ...emptyOfferForm, name: 'X' }).claimKey).toBeNull();
    const f = offerFormFrom({ ...priced, claimKey: 'pricing.team' });
    expect(f.claimKey).toBe('pricing.team');
    expect(offerInputFrom(f).claimKey).toBe('pricing.team');
  });

  /** The same omit-on-unchanged rule as the prices: an edit must not clear a claim never shown on screen. */
  it('an edit omits the claim when it was not touched, and sends it when it was', () => {
    const initial = offerFormFrom({ ...priced, claimKey: 'pricing.team' });
    expect(offerInputFrom(initial, initial)).not.toHaveProperty('claimKey');
    expect(offerInputFrom({ ...initial, claimKey: '' }, initial).claimKey).toBeNull();
    expect(offerInputFrom({ ...initial, claimKey: 'pricing.aiPilot' }, initial).claimKey).toBe('pricing.aiPilot');
  });
});
