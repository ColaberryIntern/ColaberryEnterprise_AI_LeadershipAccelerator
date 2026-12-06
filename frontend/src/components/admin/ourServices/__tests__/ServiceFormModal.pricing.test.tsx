import React from 'react';
import { createRoot, Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';
import ServiceFormModal, { emptyForm, formFrom, inputFrom, priceError } from '../ServiceFormModal';
import type { ServiceOffering } from '../../../../services/factoryApi';

/**
 * Marketplace Intake MK1.1 (CC-20261206-ab28): the pricing + delivery fields on the add/edit service form.
 * Values are obviously fake (the repo is public; real prices live only in the database).
 */
const priced: ServiceOffering = {
  id: 'svc-a', name: 'Service A', status: 'active',
  priceMin: 111, priceMax: 222, priceUnit: 'project', typicalWeeks: 3, demoUrl: 'https://example.test/demo',
};

describe('formFrom / inputFrom', () => {
  it('round-trips the five pricing fields', () => {
    const f = formFrom(priced);
    expect(f).toMatchObject({ priceMin: '111', priceMax: '222', priceUnit: 'project', typicalWeeks: '3', demoUrl: 'https://example.test/demo' });
    expect(inputFrom(f)).toMatchObject({ priceMin: 111, priceMax: 222, priceUnit: 'project', typicalWeeks: 3, demoUrl: 'https://example.test/demo' });
  });

  it('a new service with blank pricing sends nulls (not priced yet)', () => {
    expect(inputFrom({ ...emptyForm, name: 'X' })).toMatchObject({ priceMin: null, priceMax: null, priceUnit: null, typicalWeeks: null, demoUrl: null });
  });

  it('an edit omits pricing fields the person did not change, so a stored price is never wiped', () => {
    const initial = formFrom(priced);
    const body = inputFrom({ ...initial, name: 'Renamed' }, initial);
    for (const k of ['priceMin', 'priceMax', 'priceUnit', 'typicalWeeks', 'demoUrl']) expect(body).not.toHaveProperty(k);
  });

  it('an edit that opened WITHOUT stored pricing (fallback data) and changed nothing sends no pricing keys', () => {
    const initial = formFrom({ id: 'svc-b', name: 'B', status: 'active' });
    expect(inputFrom({ ...initial, name: 'B2' }, initial)).not.toHaveProperty('priceMin');
  });

  it('an edit that clears a field on purpose sends null for that field only', () => {
    const initial = formFrom(priced);
    const body = inputFrom({ ...initial, priceMax: '' }, initial);
    expect(body.priceMax).toBeNull();
    expect(body).not.toHaveProperty('priceMin');
  });
});

describe('priceError (client twin of the server check)', () => {
  it.each([
    [{ priceMin: '300', priceMax: '200' }, /Minimum price/],
    [{ priceMin: '-1' }, /0 or more/],
    [{ typicalWeeks: '0' }, /whole number/],
    [{ typicalWeeks: '1.5' }, /whole number/],
    [{ demoUrl: 'ftp://x' }, /https:\/\//],
  ])('%p is rejected', (patch, msg) => {
    expect(priceError({ ...emptyForm, ...patch })).toMatch(msg);
  });

  it('blank, equal bounds, and 0 are fine', () => {
    expect(priceError(emptyForm)).toBeNull();
    expect(priceError({ ...emptyForm, priceMin: '0', priceMax: '0', typicalWeeks: '1', demoUrl: 'https://example.test' })).toBeNull();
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
/** Set a controlled input's value the way a user would (React listens for the native input event). */
function typeInto(id: string, value: string): void {
  const el = document.getElementById(id) as HTMLInputElement;
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
  act(() => { setter?.call(el, value); el.dispatchEvent(new Event('input', { bubbles: true })); });
}

describe('ServiceFormModal pricing UI', () => {
  it('renders the five fields, blocks Save with a message when min > max, and saves once fixed', async () => {
    const onSave = jest.fn();
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => { root?.render(<ServiceFormModal title="Edit service" initial={formFrom(priced)} saving={false} onCancel={() => undefined} onSave={onSave} />); });
    for (const id of ['svc-price-min', 'svc-price-max', 'svc-price-unit', 'svc-weeks', 'svc-demo']) expect(document.getElementById(id)).not.toBeNull();
    typeInto('svc-price-min', '999');
    expect(document.getElementById('svc-pricing-error')?.textContent).toMatch(/Minimum price cannot be more/);
    const save = Array.from(container.querySelectorAll('button')).find((b) => /save service/i.test(b.textContent ?? '')) as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    typeInto('svc-price-min', '100');
    expect(document.getElementById('svc-pricing-error')).toBeNull();
    expect(save.disabled).toBe(false);
    act(() => { save.click(); });
    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onSave.mock.calls[0][0]).toMatchObject({ priceMin: '100', priceMax: '222' });
  });
});
