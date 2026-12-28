/**
 * SC8.2: "Explored on the card" on the lead page. The API is mocked; the route is covered by backend
 * adminLeadCardTapsController.test.ts.
 */
const mockGet = jest.fn();
jest.mock('../../../../utils/api', () => ({ __esModule: true, default: { get: (...a: unknown[]) => mockGet(...a) } }));

import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';
import { LeadCardTapsSection, formatVisit, type CardVisit } from '../LeadCardTaps';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const VISIT: CardVisit = {
  session_id: '5e550000-0000-4000-8000-000000000001', started_at: '2026-12-28T20:00:00.000Z', confirmed: false,
  taps: [
    { name: 'tile_open', label: 'Opened a "How can I help" tile', target: 'speaking', at: '2026-12-28T20:00:05.000Z' },
    { name: 'blueprint_saved', label: 'Saved the blueprint', target: null, at: '2026-12-28T20:03:00.000Z' },
  ],
};
let container: HTMLDivElement;
let root: Root | null = null;
beforeEach(() => { mockGet.mockReset(); container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container); });
afterEach(() => { act(() => root?.unmount()); root = null; container.remove(); });
const draw = async (el: React.ReactElement) => { await act(async () => { root?.render(el); }); };

describe('LeadCardTapsSection', () => {
  it('SC9.3: the stage line sits above the visits: opened the card, signed up, intake n of N, demo', async () => {
    mockGet.mockResolvedValue({ data: { visits: [VISIT], stages: [
      { key: 'card', label: 'Opened the card', done: true }, { key: 'signup', label: 'Signed up', done: true },
      { key: 'intake', label: 'Intake 3 of 4', done: false }, { key: 'demo', label: 'Demo not started', done: false }] } });
    await draw(<LeadCardTapsSection leadId={42} />);
    const items = Array.from(container.querySelectorAll('[data-testid="lead-card-stages"] li'));
    expect(items.map((li) => [li.textContent, li.getAttribute('data-done')])).toEqual([
      ['Opened the card (done)', 'true'], ['Signed up (done)', 'true'], ['Intake 3 of 4', 'false'], ['Demo not started', 'false']]);
  });

  it('SC9.3: an older server with no stages still shows the visits and no stage line', async () => {
    mockGet.mockResolvedValue({ data: { visits: [VISIT] } });
    await draw(<LeadCardTapsSection leadId={42} />);
    expect(container.querySelector('[data-testid="lead-card-taps"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="lead-card-stages"]')).toBeNull();
  });

  it('lists each visit\'s taps in order, labelled "email not yet confirmed"', async () => {
    mockGet.mockResolvedValue({ data: { visits: [VISIT] } });
    await draw(<LeadCardTapsSection leadId={42} />);
    expect(mockGet).toHaveBeenCalledWith('/api/admin/leads/42/card-taps', { quiet: true });
    const section = container.querySelector('[data-testid="lead-card-taps"]');
    expect(section?.textContent).toContain('Explored on the card');
    expect(section?.textContent).toContain('email not yet confirmed');
    expect(section?.textContent).toContain('2 taps');
    expect(Array.from(container.querySelectorAll('li')).map((li) => li.textContent?.replace(/^[\d:]+\s[AP]M/, ''))).toEqual([
      'Opened a "How can I help" tile (speaking)', 'Saved the blueprint',
    ]);
    expect(formatVisit(VISIT.started_at)).toBe('Dec 28, 2026, 2:00 PM CT');
  });

  it('no card visits, a failed lookup, or the switch off (404): nothing renders', async () => {
    mockGet.mockResolvedValue({ data: { visits: [] } });
    await draw(<LeadCardTapsSection leadId={1} />);
    expect(container.querySelector('[data-testid="lead-card-taps"]')).toBeNull();
    mockGet.mockRejectedValue(Object.assign(new Error('Not found'), { response: { status: 404 } }));
    await draw(<LeadCardTapsSection leadId={2} />);
    expect(container.querySelector('[data-testid="lead-card-taps"]')).toBeNull();
  });
});
