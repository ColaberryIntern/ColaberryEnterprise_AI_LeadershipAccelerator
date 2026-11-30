import React from 'react';
import { act } from 'react-dom/test-utils';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import Student360Screen from '../Student360Screen';
import { decideLink, getStudent360, resolveStudent, type StatusCard, type Student360 } from '../../../../../services/admissionsOpsStudent360Api';
import api from '../../../../../utils/api';
import { sourcesOf } from '../Student360History';
import { resolveMessage } from '../Student360Screen';

jest.mock('../../../../../services/admissionsOpsStudent360Api', () => ({ getStudent360: jest.fn(), resolveStudent: jest.fn(), decideLink: jest.fn() }));
jest.mock('../../../../../utils/api', () => ({ __esModule: true, default: { get: jest.fn() } }));
const get360 = getStudent360 as unknown as jest.Mock;
const apiGet = (api as unknown as { get: jest.Mock }).get;

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const SYNC = '2026-11-29T14:55:00.000Z';
const REF = '11111111-1111-4111-8111-111111111111';
const card = (over: Partial<StatusCard> & Pick<StatusCard, 'kind' | 'state'>): StatusCard => ({ facts: [], source: null, synced_at: null, note: null, ...over });
const DATA: Student360 = {
  sample: false, generated_at: SYNC,
  identity: { enterprise_ref: REF, name: 'Renee Okafor', email: 'renee@example.test', phone: null, program: null,
    links: [{ id: 'l-1', system: 'ghl', system_id: 'g1', match_method: 'email', confidence: 'high', status: 'linked', reason: null }] },
  lead: { state: 'known', system: 'ghl', value: 'Admissions Pipeline: Warm Leads', detail: 'Tags: open-house', changed_at: '2026-11-20T15:00:00.000Z', pulled_at: SYNC, note: null },
  cards: {
    academic: card({ kind: 'academic', state: 'known', source: 'app_colaberry', synced_at: SYNC, facts: [{ system: 'app_colaberry', value: 'Active', detail: null, as_of: SYNC }] }),
    contract: card({ kind: 'contract', state: 'down', source: 'tfc', synced_at: '2026-11-28T10:00:00.000Z', note: 'TFC portal did not answer (TimeoutError), so the contract status is not known right now.' }),
    financial: card({ kind: 'financial', state: 'not_linked', source: 'paysimple', note: 'No PaySimple record is linked to this student yet, so the payment status is not known.' }),
    placement: card({ kind: 'placement', state: 'not_recorded', source: 'app_colaberry', synced_at: SYNC, note: 'app.colaberry was read and records no placement status.' }),
  },
  systems: [],
  history: [
    { system: 'app_colaberry', at: '2026-11-25T14:00:00.000Z', kind: 'attendance', summary: 'Attended IPBC session' },
    { system: 'gmail', at: '2026-11-12T18:20:00.000Z', kind: 'email', summary: 'Asked about attending' },
    { system: 'ghl', at: '2026-08-02T16:00:00.000Z', kind: 'opportunity', summary: 'Contact created' },
  ],
  verified: [{ system: 'app_colaberry', text: 'app.colaberry record x: 1 status, 1 event.' }],
  not_known: [
    { system: 'tfc', state: 'down', text: 'TFC portal did not answer (TimeoutError).' },
    { system: 'paysimple', state: 'not_linked', text: 'PaySimple is connected, but no record there is linked.' },
    { system: 'retool', state: 'not_connected', text: 'Retool is not connected.' },
  ],
  open_items: [{ kind: 'source_down', system: 'tfc', text: 'TFC portal did not answer; check again before relying on it.' }],
};

let host: HTMLDivElement; let root: Root;
beforeEach(() => {
  host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host);
  get360.mockResolvedValue(DATA);
  apiGet.mockResolvedValue({ data: { email: 'renee@example.test', name: 'Renee Okafor', stage: 'enrolled', tracedToLead: true, company: null, title: null, withheldPanels: [], acquisition: { leadId: 1, notes: 'Prefers email' } } });
});
afterEach(() => { act(() => root.unmount()); host.remove(); });
const mount = async (ref = REF) => {
  await act(async () => {
    root.render(<MemoryRouter initialEntries={[`/admin/admissions-ops/students/${ref}`]}><Routes><Route path="/admin/admissions-ops/students/:ref" element={<Student360Screen />} /></Routes></MemoryRouter>);
  });
  for (let i = 0; i < 4; i++) await act(async () => { await Promise.resolve(); });
};
const q = (id: string) => host.querySelector(`[data-testid="${id}"]`);
const click = async (id: string) => { await act(async () => { (q(id) as HTMLButtonElement).click(); }); };

describe('AO4.2 Student 360: the four status cards', () => {
  it('each card carries its own source and sync time as data-source and data-synced-at', async () => {
    await mount();
    expect(get360).toHaveBeenCalledWith(REF);
    expect(q('student360-matched')?.textContent).toBe(`Student ID ${REF}. Linked: GHL (email).`);
    const attrs = ['academic', 'contract', 'financial', 'placement'].map((k) => {
      const el = q(`card-${k}`)!;
      return [k, el.getAttribute('data-state'), el.getAttribute('data-source'), el.getAttribute('data-synced-at')];
    });
    expect(attrs).toEqual([
      ['academic', 'known', 'app_colaberry', SYNC],
      ['contract', 'down', 'tfc', '2026-11-28T10:00:00.000Z'],
      ['financial', 'not_linked', 'paysimple', ''],
      ['placement', 'not_recorded', 'app_colaberry', SYNC],
    ]);
  });
  it('a source that is down shows its card as down, with why and the last sync, not empty', async () => {
    await mount();
    expect(q('card-contract-state')?.textContent).toBe('Did not answer');
    expect(q('card-contract-note')?.textContent).toContain('TimeoutError');
    expect(q('card-contract-source')?.textContent).toMatch(/^Source: TFC\. Last synced (?!never)/);
    expect(q('card-academic')?.textContent).toContain('Active');
    expect(q('card-financial-state')?.textContent).toBe('No linked record');
  });
});

describe('AO10.1 Student 360: the lead stage from GHL', () => {
  it('shows the stage with its source, when GHL set it, and when it was pulled', async () => {
    await mount();
    const el = q('student360-lead')!;
    expect([el.getAttribute('data-state'), el.getAttribute('data-source'), el.getAttribute('data-pulled-at')]).toEqual(['known', 'ghl', SYNC]);
    expect(q('student360-lead-value')?.textContent).toBe('Admissions Pipeline: Warm Leads');
    expect(q('student360-lead-source')?.textContent).toMatch(/^Source: GHL. Stage set .+. Pulled .+.$/);
    expect(q('student360-lead-state')).toBeNull();
  });
  it('GHL down or not linked: the state chip and why, no value', async () => {
    get360.mockResolvedValue({ ...DATA, lead: { state: 'down', system: 'ghl', value: null, detail: null, changed_at: null, pulled_at: null, note: 'GHL did not answer (UpstreamUnavailable), so the lead stage is not known right now.' } });
    await mount();
    expect(q('student360-lead-state')?.textContent).toBe('Did not answer');
    expect(q('student360-lead-note')?.textContent).toContain('UpstreamUnavailable');
    expect(q('student360-lead-value')).toBeNull();
    expect(q('student360-lead-source')?.textContent).toBe('Source: GHL.');
  });
});

describe('AO4.2 Student 360: history, not known, notes', () => {
  it('the history filters by source and comes back with All', async () => {
    await mount();
    const systems = () => [...host.querySelectorAll('[data-testid="history-event"]')].map((e) => e.getAttribute('data-system'));
    expect(systems()).toEqual(['app_colaberry', 'gmail', 'ghl']);
    await click('history-filter-gmail');
    expect(systems()).toEqual(['gmail']);
    expect(q('history-filter-gmail')?.getAttribute('aria-pressed')).toBe('true');
    await click('history-filter-all');
    expect(systems()).toHaveLength(3);
    expect(sourcesOf(DATA.history)).toEqual([{ system: 'app_colaberry', count: 1 }, { system: 'ghl', count: 1 }, { system: 'gmail', count: 1 }]);
  });
  it('the not-known panel lists each missing source with its state', async () => {
    await mount();
    const items = [...q('not-known-list')!.querySelectorAll('li')].map((li) => [li.getAttribute('data-system'), li.getAttribute('data-state')]);
    expect(items).toEqual([['tfc', 'down'], ['paysimple', 'not_linked'], ['retool', 'not_connected']]);
    expect(q('verified-list')?.textContent).toContain('app.colaberry');
    expect(q('open-items')?.textContent).toContain('TFC portal did not answer');
  });
  it('notes come from the same person profile /admin/people reads, by enrollment ref', async () => {
    await mount();
    expect(apiGet).toHaveBeenCalledWith(`/api/admin/people/profile?ref=${encodeURIComponent(`enrollment:${REF}`)}`);
    expect(q('notes-panel')?.textContent).toContain('Prefers email');
    expect(q('exceptions-panel')?.textContent).toContain('No exceptions are recorded yet');
  });
  it('a sample person is labelled and makes no profile request', async () => {
    get360.mockResolvedValue({ ...DATA, sample: true, identity: { ...DATA.identity, enterprise_ref: 'sample-renee-okafor', program: 'IPBC' } });
    await mount('sample-renee-okafor');
    expect(q('student360-sample')).not.toBeNull();
    expect(apiGet).not.toHaveBeenCalled();
    expect(q('notes-panel')?.textContent).toContain('Sample person');
  });
  it('an unknown student says so, with a way back', async () => {
    get360.mockRejectedValue({ response: { status: 404 } });
    await mount();
    expect(q('student360-error')?.textContent).toContain('No such student.');
  });
});

describe('AO4.4 identity actions on Student 360', () => {
  const resolve = resolveStudent as unknown as jest.Mock;
  const decide = decideLink as unknown as jest.Mock;
  const QUEUED: Student360 = { ...DATA, identity: { ...DATA.identity, links: [
    ...DATA.identity.links,
    { id: 'l-2', system: 'paysimple', system_id: 'p9', match_method: 'phone', confidence: 'low', status: 'needs_review', reason: 'phone matches, email differs' },
  ] } };

  it('"Find in other systems" matches as a person, reads the page again, and says what happened per system', async () => {
    resolve.mockResolvedValue({ enterprise_ref: REF, found: true, systems: [
      { system: 'ghl', outcome: 'link', detail: null }, { system: 'paysimple', outcome: 'none', detail: null }, { system: 'tfc', outcome: 'skipped', detail: 'not connected' },
    ] });
    await mount();
    await click('identity-resolve');
    for (let i = 0; i < 3; i++) await act(async () => { await Promise.resolve(); });
    expect(resolve).toHaveBeenCalledWith(REF);
    expect(get360).toHaveBeenCalledTimes(2); // read again afterwards
    expect(q('identity-message')?.textContent).toBe('GHL: linked. PaySimple: no match.');
  });

  it('a queued match can be confirmed or rejected; a linked one cannot', async () => {
    get360.mockResolvedValue(QUEUED);
    decide.mockResolvedValue(undefined);
    await mount();
    expect(q('identity-confirm-l-1')).toBeNull();
    await click('identity-confirm-l-2');
    for (let i = 0; i < 3; i++) await act(async () => { await Promise.resolve(); });
    expect(decide).toHaveBeenCalledWith('l-2', 'confirm');
    expect(q('identity-message')?.textContent).toBe('Linked.');
    await click('identity-reject-l-2');
    for (let i = 0; i < 3; i++) await act(async () => { await Promise.resolve(); });
    expect(decide).toHaveBeenLastCalledWith('l-2', 'reject');
  });

  it('a failure says nothing was changed; a sample person has no identity actions', async () => {
    resolve.mockRejectedValue(new Error('500'));
    await mount();
    await click('identity-resolve');
    for (let i = 0; i < 3; i++) await act(async () => { await Promise.resolve(); });
    expect(q('identity-message')?.textContent).toBe('That did not finish. Nothing was changed.');
    act(() => root.unmount()); root = createRoot(host);
    get360.mockResolvedValue({ ...QUEUED, sample: true });
    await mount('sample-renee-okafor');
    expect(q('identity-resolve')).toBeNull();
    expect(q('identity-confirm-l-2')).toBeNull();
  });

  it('the message names a system that did not answer, and never lists not-connected ones', () => {
    expect(resolveMessage({ enterprise_ref: REF, found: true, systems: [{ system: 'ghl', outcome: 'skipped', detail: 'TimeoutError' }, { system: 'zendesk', outcome: 'skipped', detail: 'not connected' }] }))
      .toBe('GHL: did not answer (TimeoutError).');
    expect(resolveMessage({ enterprise_ref: REF, found: true, systems: [] })).toBe('No connected system to look in.');
  });
});
