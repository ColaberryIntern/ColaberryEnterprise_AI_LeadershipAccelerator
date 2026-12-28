import React from 'react';
import { act } from 'react-dom/test-utils';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import api from '../../../utils/api';
import PersonProfilePage from '../PersonProfilePage';

/**
 * SC8.2 guard: the Synapse Connect lead sections ("Where Ali met them", SC2.3, and "Explored on the card",
 * SC8.2) must render on the 360 profile, the page /admin/leads/:id redirects to. Both were first mounted
 * on the retired AdminLeadDetailPage, which no route serves, so nobody could see them.
 */
jest.mock('../../../utils/api', () => ({ __esModule: true, default: { get: jest.fn() } }));
jest.mock('../../../components/admin/JourneyTimeline', () => ({ __esModule: true, default: () => <div /> }));
jest.mock('../../../components/admin/ActivityTimeline', () => ({ __esModule: true, default: () => <div /> }));
jest.mock('../../../components/admin/AddNoteForm', () => ({ __esModule: true, default: () => <div /> }));
jest.mock('../../../components/admin/ScheduleAppointmentModal', () => ({ __esModule: true, default: () => <div /> }));
jest.mock('../../../components/admin/lead/LeadPipelineBar', () => ({ __esModule: true, default: () => <div /> }));
jest.mock('../../../components/admin/lead/LeadStatusNotes', () => ({ __esModule: true, default: () => <div /> }));
jest.mock('../../../components/admin/lead/LeadStrategyPrep', () => ({ __esModule: true, default: () => <div /> }));
jest.mock('../../../components/admin/person/TimelineTab', () => ({ __esModule: true, default: () => <div /> }));
jest.mock('../../../components/admin/person/AcquisitionTab', () => ({ __esModule: true, default: () => <div data-testid="stub-acquisition" /> }));
jest.mock('../../../components/admin/lead/LeadFieldSource', () => ({
  LeadFieldSourceSection: ({ leadId }: { leadId: number }) => <div data-testid="stub-field-source">{leadId}</div>,
}));
jest.mock('../../../components/admin/lead/LeadCardTaps', () => ({
  LeadCardTapsSection: ({ leadId }: { leadId: number }) => <div data-testid="stub-card-taps">{leadId}</div>,
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const get = (api as unknown as { get: jest.Mock }).get;
const profile = (leadId: number | null) => ({
  email: 'dana@example.test', name: 'Dana Reyes', stage: 'lead', tracedToLead: leadId !== null, company: null, title: null,
  acquisition: { leadId, temperature: null, ghlContactUrl: null, status: 'new', notes: '', pipelineStage: 'new_lead' },
  journey: { daysKnown: 1, firstTouch: '2026-12-27T00:00:00.000Z', pageEvents: 0, sessions: null, emailsSent: 0, campaigns: 0, intentScore: 0, enrollments: 0, cardsCompleted: 0, sessionsAttended: 0 },
  timeline: [], timelineDomains: [], withheldPanels: [],
});

let host: HTMLDivElement; let root: Root;
beforeEach(() => { host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host); });
afterEach(() => { act(() => root.unmount()); host.remove(); });

const openAcquisition = async (leadId: number | null) => {
  get.mockImplementation((url: string) => (url.startsWith('/api/admin/people/profile')
    ? Promise.resolve({ data: profile(leadId) }) : Promise.resolve({ data: {} })));
  await act(async () => {
    root.render(<MemoryRouter initialEntries={['/admin/people/x']}><Routes><Route path="/admin/people/:ref" element={<PersonProfilePage />} /></Routes></MemoryRouter>);
  });
  for (let i = 0; i < 4; i++) await act(async () => { await Promise.resolve(); });
  const tab = Array.from(host.querySelectorAll('button.nav-link')).find((b) => (b.textContent ?? '').startsWith('Acquisition'));
  expect(tab).toBeDefined();
  await act(async () => { (tab as HTMLButtonElement).click(); });
};

describe('SC8.2: Synapse Connect sections on the 360 profile', () => {
  it('shows "where Ali met them" and "explored on the card" for the lead on the Acquisition tab', async () => {
    await openAcquisition(42);
    expect(host.querySelector('[data-testid="stub-acquisition"]')).not.toBeNull();
    expect(host.querySelector('[data-testid="stub-field-source"]')?.textContent).toBe('42');
    expect(host.querySelector('[data-testid="stub-card-taps"]')?.textContent).toBe('42');
  });

  it('renders neither without a lead behind the person', async () => {
    await openAcquisition(null);
    expect(host.querySelector('[data-testid="stub-acquisition"]')).not.toBeNull();
    expect(host.querySelector('[data-testid="stub-field-source"]')).toBeNull();
    expect(host.querySelector('[data-testid="stub-card-taps"]')).toBeNull();
  });
});
