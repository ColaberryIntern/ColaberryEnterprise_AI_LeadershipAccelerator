/**
 * SC2.3: the Admin leads pieces for "where Ali met them": the row badge, the filter and the lead page card.
 * The API is mocked; the routes are covered by backend leadFieldSourceFilter.test.ts.
 */
const mockGet = jest.fn();
jest.mock('../../../../utils/api', () => ({ __esModule: true, default: { get: (...a: unknown[]) => mockGet(...a) } }));

import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';
import { FieldSourceBadge, FieldSourceFilter, LeadFieldSourceSection, formatSourceDate, useFieldSourceOptions, type FieldSourceOption } from '../LeadFieldSource';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const SUMMIT: FieldSourceOption = { slug: 'ai-summit-dallas-2027-01-12', name: 'AI Summit Dallas', kind: 'event', starts_on: '2027-01-12' };
let container: HTMLDivElement;
let root: Root | null = null;
beforeEach(() => { mockGet.mockReset(); container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container); });
afterEach(() => { act(() => root?.unmount()); root = null; container.remove(); });
const draw = async (el: React.ReactElement) => { await act(async () => { root?.render(el); }); };

describe('FieldSourceBadge', () => {
  it('a Synapse Connect row shows the source name and how they arrived', async () => {
    await draw(<FieldSourceBadge lead={{ source: 'synapse_connect', utm_campaign: SUMMIT.slug, form_type: 'card_exchange' }} options={[SUMMIT]} />);
    const badge = container.querySelector('.badge');
    expect(badge?.textContent).toBe('AI Summit Dallas');
    expect(badge?.getAttribute('title')).toBe("Met through Ali's card: AI Summit Dallas, exchanged");
  });
  it('falls back to the slug when the name is not known', async () => {
    await draw(<FieldSourceBadge lead={{ source: 'synapse_connect', utm_campaign: 'legacy-west-walk', form_type: 'captured_card' }} options={[SUMMIT]} />);
    expect(container.querySelector('.badge')?.textContent).toBe('legacy-west-walk');
  });
  it('switch off (no options: the lookups answered 404): a card lead left after a rollback shows no badge', async () => {
    await draw(<FieldSourceBadge lead={{ source: 'synapse_connect', utm_campaign: SUMMIT.slug, form_type: 'card_exchange' }} options={[]} />);
    expect(container.querySelector('.badge')).toBeNull();
  });
  it('a lead from any other source gets no badge (unchanged)', async () => {
    await draw(<FieldSourceBadge lead={{ source: 'open_house', utm_campaign: SUMMIT.slug, form_type: 'card_exchange' }} options={[SUMMIT]} />);
    expect(container.querySelector('.badge')).toBeNull();
  });
});

describe('FieldSourceFilter', () => {
  it('is hidden when there are no sources and none selected', async () => {
    await draw(<FieldSourceFilter value="" options={[]} onChange={jest.fn()} />);
    expect(container.querySelector('select')).toBeNull();
  });
  it('lists the sources with their dates and reports a choice', async () => {
    const onChange = jest.fn();
    await draw(<FieldSourceFilter value="" options={[SUMMIT]} onChange={onChange} />);
    const select = container.querySelector('select') as HTMLSelectElement;
    expect(Array.from(select.options).map((o) => o.textContent)).toEqual(['All events and walks', 'AI Summit Dallas (Jan 12, 2027)']);
    await act(async () => { select.value = SUMMIT.slug; select.dispatchEvent(new Event('change', { bubbles: true })); });
    expect(onChange).toHaveBeenCalledWith(SUMMIT.slug);
  });
  it('keeps a selected slug visible even if it is not in the list (a bookmarked filter)', async () => {
    await draw(<FieldSourceFilter value="old-event" options={[]} onChange={jest.fn()} />);
    expect(Array.from((container.querySelector('select') as HTMLSelectElement).options).map((o) => o.value)).toEqual(['', 'old-event']);
  });
});

describe('useFieldSourceOptions', () => {
  function Probe(): React.ReactElement { const o = useFieldSourceOptions(); return <span>{o.map((x) => x.name).join(',') || 'none'}</span>; }
  it('loads the options; a failure leaves an empty list', async () => {
    mockGet.mockResolvedValueOnce({ data: { field_sources: [SUMMIT] } });
    await draw(<Probe />);
    expect(container.textContent).toBe('AI Summit Dallas');
    expect(mockGet).toHaveBeenCalledWith('/api/admin/leads/field-sources', { quiet: true });
    act(() => root?.unmount()); root = createRoot(container);
    mockGet.mockRejectedValueOnce({ response: { status: 403 } });
    await draw(<Probe />);
    expect(container.textContent).toBe('none');
  });
});

describe('LeadFieldSourceSection', () => {
  it('shows the source name, kind, date and how the lead arrived', async () => {
    mockGet.mockResolvedValueOnce({ data: { field_source: { ...SUMMIT, arrival: 'Exchanged on the card', known: true } } });
    await draw(<LeadFieldSourceSection leadId={7} />);
    expect(mockGet).toHaveBeenCalledWith('/api/admin/leads/7/field-source', { quiet: true });
    const text = container.querySelector('[data-testid="lead-field-source"]')?.textContent ?? '';
    expect(text).toContain('Where Ali met them');
    expect(text).toContain('AI Summit Dallas');
    expect(text).toContain('Event');
    expect(text).toContain('Jan 12, 2027');
    expect(text).toContain('Exchanged on the card');
  });
  it('says when the source record is gone', async () => {
    mockGet.mockResolvedValueOnce({ data: { field_source: { slug: 'gone', name: 'gone', kind: 'unknown', starts_on: null, arrival: 'Captured by Ali (voice note)', known: false } } });
    await draw(<LeadFieldSourceSection leadId={8} />);
    expect(container.textContent).toContain('gone (no longer on file)');
    expect(container.textContent).toContain('Not set');
  });
  it('renders nothing for a lead from another source, or when the lookup fails', async () => {
    mockGet.mockResolvedValueOnce({ data: { field_source: null } });
    await draw(<LeadFieldSourceSection leadId={9} />);
    expect(container.innerHTML).toBe('');
    act(() => root?.unmount()); root = createRoot(container);
    mockGet.mockRejectedValueOnce(new Error('Network Error'));
    await draw(<LeadFieldSourceSection leadId={10} />);
    expect(container.innerHTML).toBe('');
  });
});

describe('formatSourceDate', () => {
  it('formats a date-only value without shifting the day, and ignores anything else', () => {
    expect(formatSourceDate('2027-01-01')).toBe('Jan 1, 2027');
    expect(formatSourceDate(null)).toBe('');
    expect(formatSourceDate('soon')).toBe('');
  });
});
