const mockGetMine = jest.fn();
jest.mock('../../../services/packPartnerApi', () => {
  const actual = jest.requireActual('../../../services/packPartnerApi');
  return { ...actual, getMyPackLinks: (...a: unknown[]) => mockGetMine(...a) };
});

import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';
import SolutionPackLinksPanel from '../SolutionPackLinksPanel';
import { dollarsToCents, money } from '../../../services/packPartnerApi';

/** SP2.2: the partner's own pack links on the referral dashboard; hidden with no codes or on a failed load. */
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const link = {
  source_id: 's1', source_slug: 'partner-insurance-a1b2c3d4', code: 'pc0001', name: 'Pat Example (insurance agency)', pack_slug: 'insurance',
  industry: 'insurance agency', pack_status: 'live', url: 'https://enterprise.colaberry.ai/solutions/insurance?s=pc0001',
  qr_svg_data_uri: 'data:image/svg+xml;base64,QR', qr_png_data_uri: 'data:image/png;base64,QR',
  visits: 7, demos_tried: 3, leads: 2, customers: 1, commission_owed_cents: 4990, commission_paid_cents: 0,
};
const detail = (links = [link]) => ({
  partner: { id: 'p', name: 'Pat Example', email: null, status: 'active' }, links, customers: [], commissions: [],
  totals: { pending_cents: 4990, approved_cents: 0, paid_cents: 0, owed_cents: 4990 },
});

let container: HTMLDivElement;
let root: Root | null = null;
beforeEach(() => { container = document.createElement('div'); document.body.appendChild(container); mockGetMine.mockReset(); });
afterEach(() => { act(() => root?.unmount()); root = null; container.remove(); });
async function render() {
  await act(async () => { root = createRoot(container); root.render(<SolutionPackLinksPanel />); });
}

it('shows each link, its QR and its funnel with the commission owed', async () => {
  mockGetMine.mockResolvedValue(detail());
  await render();
  expect(container.textContent).toContain('Solution Pack links');
  expect(container.querySelector('a[href="https://enterprise.colaberry.ai/solutions/insurance?s=pc0001"]')).not.toBeNull();
  expect(container.querySelector('img')?.getAttribute('src')).toBe('data:image/svg+xml;base64,QR');
  expect(container.querySelector('a[download="qr-insurance.png"]')).not.toBeNull();
  expect(container.textContent).toContain('$49.90');
  expect(container.textContent).not.toMatch(/\bfree\b/i);
});

it('renders nothing with no codes, and nothing on a failed load', async () => {
  mockGetMine.mockResolvedValue(detail([]));
  await render();
  expect(container.innerHTML).toBe('');
  act(() => root?.unmount());
  mockGetMine.mockRejectedValue(new Error('401'));
  await render();
  expect(container.innerHTML).toBe('');
});

it('dollars typed by a person become whole cents', () => {
  expect(dollarsToCents('499')).toBe(49900);
  expect(dollarsToCents('$1,299.5')).toBe(129950);
  expect(dollarsToCents('0')).toBeNull();
  expect(dollarsToCents('12.345')).toBeNull();
  expect(dollarsToCents('abc')).toBeNull();
  expect(money(4990)).toBe('$49.90');
});
