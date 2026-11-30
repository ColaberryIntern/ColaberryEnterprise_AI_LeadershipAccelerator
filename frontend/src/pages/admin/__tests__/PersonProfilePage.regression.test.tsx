import React from 'react';
import { act } from 'react-dom/test-utils';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import api from '../../../utils/api';
import PersonProfilePage from '../PersonProfilePage';

/**
 * AO4.2 regression: /admin/people/:ref renders as before after the header and the fetches moved out to
 * usePersonProfile, PersonKpiRow and PersonHeaderActions. The heavy panels are stubbed; the page shell is real.
 */
jest.mock('../../../utils/api', () => ({ __esModule: true, default: { get: jest.fn() } }));
jest.mock('../../../components/admin/JourneyTimeline', () => ({ __esModule: true, default: () => <div data-testid="stub-journey" /> }));
jest.mock('../../../components/admin/ActivityTimeline', () => ({ __esModule: true, default: () => <div data-testid="stub-activity" /> }));
jest.mock('../../../components/admin/AddNoteForm', () => ({ __esModule: true, default: () => <div data-testid="stub-addnote" /> }));
jest.mock('../../../components/admin/ScheduleAppointmentModal', () => ({ __esModule: true, default: () => <div data-testid="stub-schedule" /> }));
jest.mock('../../../components/admin/lead/LeadPipelineBar', () => ({ __esModule: true, default: () => <div data-testid="stub-pipeline" /> }));
jest.mock('../../../components/admin/lead/LeadStatusNotes', () => ({ __esModule: true, default: () => <div data-testid="stub-statusnotes" /> }));
jest.mock('../../../components/admin/lead/LeadStrategyPrep', () => ({ __esModule: true, default: () => <div data-testid="stub-strategyprep" /> }));
jest.mock('../../../components/admin/person/TimelineTab', () => ({ __esModule: true, default: () => <div data-testid="stub-timeline" /> }));
jest.mock('../../../components/admin/person/AcquisitionTab', () => ({ __esModule: true, default: () => <div data-testid="stub-acquisition" /> }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const get = (api as unknown as { get: jest.Mock }).get;
const PROFILE = {
  email: 'renee@example.test', name: 'Renee Okafor', stage: 'enrolled', tracedToLead: true, company: null, title: null,
  acquisition: { leadId: 42, temperature: null, ghlContactUrl: 'https://app.gohighlevel.example/contact/1', status: 'new', notes: 'Called twice', pipelineStage: 'won' },
  journey: { daysKnown: 120, firstTouch: '2026-08-01T00:00:00.000Z', pageEvents: 14, sessions: null, emailsSent: 3, campaigns: 1, intentScore: 60, enrollments: 1, cardsCompleted: 0, sessionsAttended: 2 },
  timeline: [], timelineDomains: [], withheldPanels: ['billing'],
};

let host: HTMLDivElement; let root: Root;
beforeEach(() => {
  host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host);
  get.mockImplementation((url: string) => {
    if (url.startsWith('/api/admin/people/profile')) return Promise.resolve({ data: PROFILE });
    if (url.endsWith('/journey')) return Promise.resolve({ data: { metrics: { total_touchpoints: 15 } } });
    return Promise.resolve({ data: {} });
  });
});
afterEach(() => { act(() => root.unmount()); host.remove(); });
const mount = async (ref: string) => {
  await act(async () => {
    root.render(<MemoryRouter initialEntries={[`/admin/people/${ref}`]}><Routes><Route path="/admin/people/:ref" element={<PersonProfilePage />} /></Routes></MemoryRouter>);
  });
  for (let i = 0; i < 4; i++) await act(async () => { await Promise.resolve(); });
};

describe('AO4.2 person profile regression', () => {
  it('renders the header, KPI row, GHL link, withheld notice and lead panels as before', async () => {
    await mount(encodeURIComponent('lead:42'));
    expect(get).toHaveBeenCalledWith('/api/admin/people/profile?ref=lead%3A42');
    expect(host.textContent).toContain('Renee Okafor');
    expect(host.textContent).toContain('Known for');
    expect(host.textContent).toContain('Page events');
    expect(host.textContent).toContain('Classes attended'); // shown because 2 > 0
    expect(host.textContent).not.toContain('Cards completed'); // hidden because 0
    expect(host.querySelector('[data-testid="ghl-contact-link"]')?.getAttribute('href')).toBe(PROFILE.acquisition.ghlContactUrl);
    expect(host.textContent).toContain('Schedule appointment');
    expect(host.textContent).toContain('Your role does not include billing');
    expect(host.querySelector('[data-testid="stub-pipeline"]')).not.toBeNull();
    // the lead-sourced second pass still runs, on the Lead page's own endpoints
    expect(get).toHaveBeenCalledWith('/api/admin/leads/42');
    expect(get).toHaveBeenCalledWith('/api/admin/leads/42/journey');
  });

  it('a 404 still reads as "no such person"', async () => {
    get.mockRejectedValue({ response: { status: 404 } });
    await mount('nobody%40example.test');
    expect(host.textContent).toContain('No such person, or not visible to your role.');
  });
});
