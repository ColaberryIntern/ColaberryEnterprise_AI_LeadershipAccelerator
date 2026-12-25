/**
 * SC2.3 wiring on the real Admin leads page: the "Where Ali met them" filter reaches the list request, a Synapse
 * Connect row carries its badge, and other rows do not. The API is mocked by URL.
 */
const mockGet = jest.fn();
jest.mock('../../../utils/api', () => ({
  __esModule: true,
  default: { get: (...a: unknown[]) => mockGet(...a), put: jest.fn(async () => ({ data: {} })), post: jest.fn(async () => ({ data: {} })) },
}));

import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';
import { MemoryRouter } from 'react-router-dom';
import AdminLeadsPage from '../AdminLeadsPage';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const SUMMIT = { slug: 'ai-summit-dallas-2027-01-12', name: 'AI Summit Dallas', kind: 'event', starts_on: '2027-01-12' };
const lead = (id: number, extra: Record<string, unknown>) => ({
  id, name: `Lead ${id}`, email: `l${id}@example.com`, company: '', title: '', phone: '', status: 'new', lead_score: 0,
  created_at: '2027-01-12T15:00:00Z', ...extra,
});
const LEADS = [
  lead(1, { source: 'synapse_connect', form_type: 'card_exchange', utm_campaign: SUMMIT.slug }),
  lead(2, { source: 'open_house', form_type: 'open_house', utm_campaign: 'spring' }),
];

function answer(url: string): unknown {
  if (url === '/api/admin/leads/field-sources') return { field_sources: [SUMMIT] };
  if (url === '/api/admin/leads/source-groups') return { groups: [] };
  if (url === '/api/admin/leads/view-preference') return { preference: { websites: [], locked: false } };
  if (url === '/api/admin/leads/stats') return { total: 2, byStatus: {}, conversionRate: '0', highIntent: 0, thisMonth: 2 };
  if (url === '/api/admin/leads') return { leads: LEADS, total: 2, page: 1, totalPages: 1, appliedWebsites: [] };
  return {};
}

let container: HTMLDivElement;
let root: Root | null = null;
beforeEach(() => {
  mockGet.mockReset().mockImplementation(async (url: string) => ({ data: answer(url) }));
  container = document.createElement('div');
  document.body.appendChild(container);
});
afterEach(() => { act(() => root?.unmount()); root = null; container.remove(); });

async function render(): Promise<void> {
  root = createRoot(container);
  await act(async () => { root?.render(<MemoryRouter><AdminLeadsPage /></MemoryRouter>); });
  await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
}
const listCalls = () => mockGet.mock.calls.filter((c) => c[0] === '/api/admin/leads');

describe('Admin leads: where Ali met them', () => {
  it('Synapse Connect off (field-sources answers 404): no filter, no card form types, as before Synapse Connect', async () => {
    mockGet.mockImplementation(async (url: string) => {
      if (url === '/api/admin/leads/field-sources') throw Object.assign(new Error('Not found'), { response: { status: 404 } });
      return { data: answer(url) };
    });
    await render();
    expect(container.querySelector('#lead-field-source')).toBeNull();
    for (const t of ['card_exchange', 'card_blueprint', 'captured_card', 'captured_voice']) expect(container.querySelector(`option[value="${t}"]`)).toBeNull();
    expect(container.querySelector('option[value="open_house"]')).not.toBeNull();
    expect(listCalls().every((c) => !(c[1] as { params?: Record<string, unknown> })?.params?.field_source)).toBe(true);
  });

  it('Synapse Connect on: the card form types are in the Form filter', async () => {
    await render();
    for (const t of ['card_exchange', 'card_blueprint', 'captured_card', 'captured_voice']) expect(container.querySelector(`option[value="${t}"]`)).not.toBeNull();
  });

  it('the filter sends field_source on the list request', async () => {
    await render();
    const select = container.querySelector('#lead-field-source') as HTMLSelectElement;
    expect(select).not.toBeNull();
    await act(async () => { select.value = SUMMIT.slug; select.dispatchEvent(new Event('change', { bubbles: true })); });
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    const last = listCalls()[listCalls().length - 1];
    expect(last[1].params.field_source).toBe(SUMMIT.slug);
  });

  it('a Synapse Connect row carries the badge; the other row does not', async () => {
    await render();
    const badges = Array.from(container.querySelectorAll('[data-field-source]'));
    expect(badges.map((b) => b.textContent)).toEqual(['AI Summit Dallas']);
  });

  it('the Form filter offers the four card arrival types', async () => {
    await render();
    const labels = Array.from(container.querySelectorAll('select option')).map((o) => o.textContent);
    expect(labels).toEqual(expect.arrayContaining(['Card: exchange', 'Card: blueprint', 'Card: captured by Ali', 'Voice: captured by Ali']));
  });
});
