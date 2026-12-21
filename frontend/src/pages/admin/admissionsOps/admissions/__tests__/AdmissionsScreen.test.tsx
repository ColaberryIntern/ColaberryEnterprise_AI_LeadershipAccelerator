import React from 'react';
import { act } from 'react-dom/test-utils';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import AdmissionsScreen from '../AdmissionsScreen';
import { getAdmissions, getOpenHouseRegistrants, type AdmissionsPayload, type OpenHouseRegistrantList } from '../../../../../services/admissionsOpsAdmissionsApi';

jest.mock('../../../../../services/admissionsOpsAdmissionsApi', () => ({ getAdmissions: jest.fn(), getOpenHouseRegistrants: jest.fn() }));
const get = getAdmissions as unknown as jest.Mock;
const getRegs = getOpenHouseRegistrants as unknown as jest.Mock;

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const AT = '2026-12-02T16:00:00.000Z';
const DATA: AdmissionsPayload = {
  generated_at: AT, period: { label: 'Last 30 days', starts_on: '2026-11-03', ends_on: '2026-12-02', from_target: false },
  counts: [
    { key: 'registrations', label: 'Registered', value: 557, source: 'app_colaberry', pulled_at: AT, link: null },
    { key: 'confirmed_paid', label: 'Confirmed paid', value: 22, source: 'app_colaberry', pulled_at: AT, link: '/admin/admissions-ops/payments' },
    { key: 'revenue', label: 'Revenue recorded on paid enrollments', value: 6659, source: 'app_colaberry', pulled_at: AT, link: '/admin/admissions-ops/payments' },
  ],
  lifecycle: [{ stage: 'Lead and opportunity', system: 'ghl', value: null, pulled_at: null, note: 'Not read: nothing reads GHL opportunity stages yet' }, { stage: 'Paid', system: 'app_colaberry', value: 22, pulled_at: AT, note: null }],
  pipeline: { source: 'app_colaberry', pulled_at: AT, link: '/admin/pipeline', note: 'The hand-kept sales pipeline.', stages: [{ stage: 'new_lead', label: 'New lead', n: 16965 }] },
  ghl_pipeline: { source: 'ghl', pulled_at: AT, pipeline: 'Admissions Pipeline', total: 12828, stages: [{ stage: 'New Leads (No Value)', n: 1539 }, { stage: 'Customer', n: 1618 }], unread: null },
  exceptions: [{ id: 'al-1', trigger: 'Paid but not activated', subject: 'Marcus', reason: 'Paid, but portal access is off.' }],
  follow_ups: [
    { appointment_id: 'ap-1', lead_id: 7, name: 'never@example.test', due_at: AT, title: 'Call back', last_contact: null, link: '/admin/leads/7' },
    { appointment_id: 'ap-2', lead_id: 8, name: 'Dana', due_at: AT, title: null, last_contact: { at: '2026-11-10T15:00:00.000Z', channel: 'call', gist: 'Asked about the monthly plan' }, link: '/admin/leads/8' },
  ],
  open_house: { source: 'app_colaberry', pulled_at: AT, events: [{ event_id: 'ev-1', first_registered: '2026-11-01T00:00:00.000Z', registered: 241, linked: 241, paid_after: 3 }] },
  not_read: [{ what: 'Lost reasons', why: 'No system records why a lead was lost', needs: 'A place to record it' }],
  sources: { app_colaberry: AT },
};
const REGS: OpenHouseRegistrantList = {
  generated_at: AT, event: { event_id: 'oh-1217', name: 'Open House', starts_at: '2026-12-18T00:00:00.000Z' },
  eventbrite_status: 'ok', phones_status: 'ok',
  registrants: [
    { name: 'Ada Lane', email: 'ada@example.test', phone: '(555) 010-1000', registered_via: 'both', registered_at: AT },
    { name: null, email: 'eb@example.test', phone: null, registered_via: 'eventbrite', registered_at: null },
  ],
};
let host: HTMLDivElement; let root: Root;
beforeEach(() => { host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host); get.mockResolvedValue(DATA); getRegs.mockResolvedValue(REGS); });
afterEach(() => { act(() => root.unmount()); host.remove(); });
const mount = async () => { await act(async () => { root.render(<MemoryRouter><AdmissionsScreen /></MemoryRouter>); }); for (let i = 0; i < 3; i++) await act(async () => { await Promise.resolve(); }); };
const q = (id: string) => host.querySelector(`[data-testid="${id}"]`);

describe('AO6.1 Admissions screen', () => {
  it('every count shows its source and pull time; paid and revenue link to Payments', async () => {
    await mount();
    expect(q('count-registrations')?.getAttribute('data-source')).toBe('app_colaberry');
    expect(q('count-registrations')?.getAttribute('data-pulled-at')).toBe(AT);
    expect(q('count-revenue')?.textContent).toContain('$6,659');
    expect(q('count-confirmed_paid')?.querySelector('a')?.getAttribute('href')).toBe('/admin/admissions-ops/payments');
    expect(q('count-registrations')?.querySelector('a')).toBeNull();
  });
  it('a stage nobody reads says not read; follow-ups keep last-contact-first order; what is missing is listed', async () => {
    await mount();
    expect(q('admissions-lifecycle')?.textContent).toContain('Lead and opportunity (GHL): not read');
    expect([...host.querySelectorAll('[data-testid="followup"]')].map((li) => li.textContent)).toEqual([
      expect.stringContaining('No contact recorded yet'), expect.stringContaining('by call: Asked about the monthly plan'),
    ]);
    expect(q('admissions-not-read')?.textContent).toContain('Lost reasons.');
    expect(host.querySelector('a[href="/admin/pipeline"]')).not.toBeNull();
    expect(q('admissions-open-house-source')?.textContent).toMatch(/^app\.colaberry, pulled .+\.$/);
    // a7cc9323: the link no longer leaves for the Marketing page (gated to a section Admissions holders may lack)
    expect(host.querySelector('a[href="/admin/marketing/open-house-attendees"]')).toBeNull();
    expect(q('admissions-open-house-registrants-link')?.getAttribute('href')).toBe('#open-house-registrants');
    expect(host.querySelector('#open-house-registrants')).not.toBeNull();
    expect(q('admissions-open-house')?.textContent).toContain('ev-1');
    expect(q('admissions-lifecycle')?.textContent).toMatch(/Paid \(app\.colaberry\): 22 \(pulled /);
  });
  it('AO10.1: the GHL Admissions Pipeline by stage with its source; when unread, the reason and no number', async () => {
    await mount();
    expect([...(q('admissions-ghl-pipeline')?.querySelectorAll('li') ?? [])].map((li) => li.textContent)).toEqual(['New Leads (No Value): 1,539', 'Customer: 1,618']);
    expect(q('admissions-ghl-source')?.textContent).toMatch(/^GHL, 12,828 in all, pulled .+.$/);
    expect(q('admissions-ghl-unread')).toBeNull();
    act(() => root.unmount()); root = createRoot(host);
    get.mockResolvedValue({ ...DATA, ghl_pipeline: { source: 'ghl', pulled_at: null, pipeline: 'Admissions Pipeline', total: null, stages: [], unread: 'GHL did not answer (UpstreamUnavailable)' } });
    await mount();
    expect(q('admissions-ghl-unread')?.textContent).toBe('Not read: GHL did not answer (UpstreamUnavailable). No number is shown rather than a guess.');
    expect(q('admissions-ghl-pipeline')).toBeNull();
  });
  it('no follow-ups says so; a failed load says so', async () => {
    get.mockResolvedValue({ ...DATA, follow_ups: [] });
    await mount();
    expect(q('followups-none')).not.toBeNull();
    act(() => root.unmount()); root = createRoot(host);
    get.mockRejectedValue(new Error('x'));
    await mount();
    expect(q('admissions-error')).not.toBeNull();
  });
});

describe('Open House registrants (board request a7cc9323)', () => {
  const remount = async () => { act(() => root.unmount()); root = createRoot(host); await mount(); };
  it('lists name, email and phone with mailto and tel links; a missing name or phone says so', async () => {
    await mount();
    const rows = [...host.querySelectorAll('[data-testid="oh-registrant"]')];
    expect(rows).toHaveLength(2);
    expect(rows[0].textContent).toContain('Ada Lane');
    expect(rows[0].querySelector('a[href="mailto:ada@example.test"]')).not.toBeNull();
    expect(rows[0].querySelector('a[href="tel:5550101000"]')?.textContent).toBe('(555) 010-1000');
    expect(rows[1].textContent).toContain('Not given');
    expect(rows[1].textContent).toContain('Not on file');
    expect(rows[1].textContent).toContain('Eventbrite');
    expect(q('oh-registrants-event')?.textContent).toContain('2 registered');
  });
  it('each name opens that person\'s 360 record, even when no name was given', async () => {
    await mount();
    const links = [...host.querySelectorAll('[data-testid="oh-registrant-360"]')];
    expect(links).toHaveLength(2);
    expect(links[0].getAttribute('href')).toBe('/admin/people/ada%40example.test');
    expect(links[0].textContent).toBe('Ada Lane');
    expect(links[1].getAttribute('href')).toBe('/admin/people/eb%40example.test');
    expect(links[1].textContent).toBe('Not given');
    expect(links[1].getAttribute('aria-label')).toContain('eb@example.test');
  });
  it('a 403 says the login lacks access and shows no table; the rest of the screen still renders', async () => {
    getRegs.mockRejectedValue({ response: { status: 403 } });
    await mount();
    expect(q('oh-registrants-denied')).not.toBeNull();
    expect(q('oh-registrants')).toBeNull();
    expect(q('ops-admissions')).not.toBeNull();
  });
  it('any other failure offers a retry, and the retry loads the list', async () => {
    getRegs.mockRejectedValueOnce(new Error('boom'));
    await mount();
    expect(q('oh-registrants-error')).not.toBeNull();
    await act(async () => { (q('oh-registrants-error')?.querySelector('button') as HTMLButtonElement).click(); });
    for (let i = 0; i < 3; i++) await act(async () => { await Promise.resolve(); });
    expect(host.querySelectorAll('[data-testid="oh-registrant"]')).toHaveLength(2);
  });
  it('an unread Eventbrite roster or phone lookup is said plainly; no event and no registrants say so', async () => {
    getRegs.mockResolvedValue({ ...REGS, eventbrite_status: 'unavailable', phones_status: 'unavailable' });
    await mount();
    expect(q('oh-registrants-eb-unavailable')).not.toBeNull();
    expect(q('oh-registrants-phones-unavailable')).not.toBeNull();
    getRegs.mockResolvedValue({ ...REGS, event: null, registrants: [] });
    await remount();
    expect(q('oh-registrants-no-event')).not.toBeNull();
    getRegs.mockResolvedValue({ ...REGS, registrants: [] });
    await remount();
    expect(q('oh-registrants-none')).not.toBeNull();
  });
});
