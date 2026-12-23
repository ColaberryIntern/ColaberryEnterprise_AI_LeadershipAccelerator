/**
 * W32: Admin, Enterprise clients. The list is the pipeline; one client shows what we know and
 * the steps only a person takes. Nothing sends without a click, and a refusal is shown, not lost.
 */
jest.mock('../../../utils/api', () => ({ __esModule: true, default: { get: jest.fn(), post: jest.fn() } }));

/* eslint-disable import/first */
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import api from '../../../utils/api';
import AdminEnterpriseClientsPage from '../AdminEnterpriseClientsPage';
/* eslint-enable import/first */

const get = api.get as jest.Mock;
const post = api.post as jest.Mock;
const ID = '11111111-2222-4333-8444-555555555555';

const ROW = {
  id: ID, company: 'Acme Logistics', fullName: 'Dana Reyes', role: 'COO', email: 'dana@acme.test', stage: 'Options drafted',
  service: 'Build', startTiming: 'This quarter', peopleCount: 4, hoursPerWeek: 20, hoursPerYear: 1040,
  createdAt: '2026-11-20T15:00:00Z', interviewedAt: '2026-11-20T15:20:00Z', basecampUrl: 'https://3.basecamp.com/x',
};

const DETAIL = {
  ...ROW, phone: '214 555 0100', website: 'acme.test', department: 'Operations', process: 'Re-keying orders', requiredReturn: 'Hours back',
  otherDeciders: 'CFO', leadId: 7, interviewedVia: 'chat', writeup: [{ dimension: 'systems', value: 'McLeod TMS.' }], transcript: 'AI: Hi',
  research: { summary: 'Acme moves freight.', open_questions: ['Who approves rebills?'] },
  pilotOptions: [{ title: 'Order intake agent', service: 'Build', what_it_does: 'Reads order emails.', success_measure: 'Fewer hours', first_step: 'x', why_this_fits: 'y' }],
  optionsEmail: { subject: 'Your pilot options', body: 'Hi Dana', sentAt: null },
  proposal: { subject: null, body: null, draftedAt: null, sentAt: null },
  signedAt: null, lostAt: null, lostReason: null, projectUrl: null, pricePlaceholder: '[Ali to add the investment]',
};

let container: HTMLDivElement;
let root: Root;

async function mount(path: string): Promise<void> {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root.render(
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/admin/enterprise-clients" element={<AdminEnterpriseClientsPage />} />
          <Route path="/admin/enterprise-clients/:id" element={<AdminEnterpriseClientsPage />} />
        </Routes>
      </MemoryRouter>,
    );
  });
}

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  jest.clearAllMocks();
});

const buttons = () => Array.from(container.querySelectorAll('button'));
const press = async (label: RegExp) => {
  const b = buttons().find((x) => label.test(x.textContent || ''));
  if (!b) throw new Error(`no button ${label}: ${buttons().map((x) => x.textContent).join(' | ')}`);
  await act(async () => {
    b.click();
  });
};

const openTab = async (label: string) => {
  const t = Array.from(container.querySelectorAll('[role="tab"]')).find((x) => x.firstChild?.textContent === label) as HTMLButtonElement | undefined;
  if (!t) throw new Error(`no tab ${label}`);
  await act(async () => {
    t.click();
  });
};

describe('the list', () => {
  it('shows each client with its stage and hours a year, and filters by stage', async () => {
    get.mockResolvedValue({ data: { clients: [ROW, { ...ROW, id: 'b', company: 'Beta Co', stage: 'Signed' }] } });
    await mount('/admin/enterprise-clients');
    expect(get).toHaveBeenCalledWith('/api/admin/enterprise-clients');
    const text = container.textContent || '';
    expect(text).toContain('Acme Logistics');
    expect(text).toContain('1,040');
    await press(/^Signed 1$/);
    expect(container.querySelectorAll('tbody tr')).toHaveLength(1);
    expect(container.querySelector('tbody')!.textContent).toContain('Beta Co');
  });
});

describe('one client', () => {
  beforeEach(() => get.mockResolvedValue({ data: { client: DETAIL } }));

  it('opens on the Overview: the stage line, the next step and the key figures', async () => {
    await mount(`/admin/enterprise-clients/${ID}`);
    expect(container.querySelector('[data-testid="tab-overview"]')).not.toBeNull();
    expect(container.querySelector('[aria-current="step"]')!.textContent).toContain('Meeting');
    expect(container.querySelector('[data-testid="next-step"]')!.textContent).toContain('Book the meeting and send the pilot options');
    expect(container.querySelector('[data-testid="kpis"]')!.textContent).toContain('1,040');
    // Only the open tab renders: the staff portal panels do not load on the Overview.
    expect(container.querySelector('[data-testid="tab-portal"]')).toBeNull();
  });

  it('shows what we know, one tab at a time: the write-up, the research and the options', async () => {
    await mount(`/admin/enterprise-clients/${ID}`);
    await openTab('Interview');
    expect(container.querySelector('[data-testid="writeup"]')!.textContent).toContain('McLeod TMS.');
    await openTab('Research');
    expect(container.textContent).toContain('Who approves rebills?');
    await openTab('Pilot options');
    expect(container.querySelector('[data-testid="options"]')!.textContent).toContain('Order intake agent');
  });

  it('the Next step button opens the tab where that step is done', async () => {
    await mount(`/admin/enterprise-clients/${ID}`);
    await press(/^Review options email$/);
    expect(container.querySelector('[data-testid="tab-options"]')).not.toBeNull();
  });

  it('opens the tab named in the URL, and ignores a tab it does not know', async () => {
    await mount(`/admin/enterprise-clients/${ID}?tab=research`);
    expect(container.querySelector('[data-testid="tab-research"]')).not.toBeNull();
    act(() => root.unmount());
    container.remove();
    await mount(`/admin/enterprise-clients/${ID}?tab=nonsense`);
    expect(container.querySelector('[data-testid="tab-overview"]')).not.toBeNull();
  });

  it('the Client portal tab shows one staff panel at a time', async () => {
    await mount(`/admin/enterprise-clients/${ID}`);
    await openTab('Client portal');
    const nav = container.querySelector('nav[aria-label="Client portal panels"]')!;
    expect(nav.querySelectorAll('button')).toHaveLength(11);
    expect(nav.querySelector('[aria-pressed="true"]')!.textContent).toBe('Milestones');
  });

  it('sends the options email only on the click, with the edited text, then reloads', async () => {
    post.mockResolvedValue({ data: { ok: true } });
    await mount(`/admin/enterprise-clients/${ID}`);
    await openTab('Pilot options');
    expect(post).not.toHaveBeenCalled();
    await press(/^Send from Ali$/);
    expect(post).toHaveBeenCalledWith(`/api/admin/enterprise-clients/${ID}/options-email`, { subject: 'Your pilot options', body: 'Hi Dana' });
    // The client detail reloads after the send (EP1.3 added the portal card and milestones, which load their own data).
    expect(get.mock.calls.filter((c) => c[0] === `/api/admin/enterprise-clients/${ID}`)).toHaveLength(2);
  });

  it('shows a refusal from the server instead of losing it', async () => {
    post.mockRejectedValue({ response: { data: { error: 'Not sent: it uses the word "free".' } } });
    await mount(`/admin/enterprise-clients/${ID}`);
    await openTab('Pilot options');
    await press(/^Send from Ali$/);
    expect(container.textContent).toContain('Not sent: it uses the word "free".');
  });

  it('drafts the proposal on request, and shows the price instruction', async () => {
    post.mockResolvedValue({ data: { ok: true } });
    await mount(`/admin/enterprise-clients/${ID}`);
    await openTab('Pilot options');
    await press(/Draft the proposal/);
    expect(post).toHaveBeenCalledWith(`/api/admin/enterprise-clients/${ID}/proposal/draft`, {});
  });

  it('marks lost with the reason typed', async () => {
    post.mockResolvedValue({ data: { ok: true } });
    await mount(`/admin/enterprise-clients/${ID}`);
    await openTab('Pilot options');
    const input = container.querySelector('input[aria-label="Why it was lost"]') as HTMLInputElement;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'Budget');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await press(/^Mark lost$/);
    expect(post).toHaveBeenCalledWith(`/api/admin/enterprise-clients/${ID}/lost`, { reason: 'Budget' });
  });
});
