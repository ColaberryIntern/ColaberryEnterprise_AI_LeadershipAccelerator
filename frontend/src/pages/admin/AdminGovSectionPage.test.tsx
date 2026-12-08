import React from 'react';
import { createRoot, Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';
import AdminGovSectionPage from './AdminGovSectionPage';
import * as sectionApi from '../../services/adminGovSectionApi';
import type { GovSection } from '../../services/adminGovSectionApi';

// GV2.2: the gov lead's section renders the four lists, answers a need in place and reads the list again.
jest.mock('../../services/adminGovSectionApi');
const api = sectionApi as jest.Mocked<typeof sectionApi>;

const P = '11111111-2222-4333-8444-555555555551';
const section = (over: Partial<GovSection> = {}): GovSection => ({
  generatedAt: '2026-12-08T15:40:00Z', generatedAtCt: 'Dec 8, 9:40 AM CT', week: { from: '2026-12-08', to: '2026-12-13' },
  needs: [{ projectId: P, contract: 'Alpha', key: 'a', ask: 'How many staff?', why: 'Staffing plan', kind: 'fact', format: 'number',
    blocking: 'fatal', options: [], recordFields: [], example: '12', waitingSince: '2026-12-02T10:00:00Z', waitingSinceCt: 'Dec 2, 4:00 AM CT', daysWaiting: 6 }],
  packages: [{ projectId: P, contract: 'Alpha', agency: 'City', documents: 3, readySince: null, readySinceCt: 'Dec 7, 2:00 PM CT', closeDate: '2026-12-10', closeDateCt: 'Dec 10', daysLeft: 2 }],
  filings: [{ projectId: P, contract: 'Alpha', agency: 'City', closeDate: '2026-12-10', closeDateCt: 'Dec 10', daysLeft: 2, status: 'preparing' }],
  results: [{ projectId: P, contract: 'Beta', agency: null, submittedAt: null, submittedAtCt: 'Dec 1, 11:00 AM CT', externalRef: 'CONF-1' }],
  problems: [], ...over,
});

let container: HTMLDivElement; let root: Root;
beforeEach(() => { container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container); jest.resetAllMocks(); });
afterEach(() => { act(() => root.unmount()); container.remove(); });
const flush = async () => { await act(async () => { await Promise.resolve(); await Promise.resolve(); }); };

it('shows the four lists with Central times', async () => {
  api.fetchGovSection.mockResolvedValue(section());
  await act(async () => { root.render(<AdminGovSectionPage />); });
  await flush();
  const text = container.textContent ?? '';
  expect(text).toContain('Needs waiting on you (1)');
  expect(text).toContain('Waiting since Dec 2, 4:00 AM CT');
  expect(text).toContain('Packages to review (1)');
  expect(text).toContain('Filings due this week (1)');
  expect(text).toContain('Due Dec 10 (2 days)');
  expect(text).toContain('Results to record (1)');
});

it('empty: each list says nothing is waiting', async () => {
  api.fetchGovSection.mockResolvedValue(section({ needs: [], packages: [], filings: [], results: [] }));
  await act(async () => { root.render(<AdminGovSectionPage />); });
  await flush();
  expect(container.textContent).toContain('No needs are waiting on you.');
  expect(container.textContent).toContain('Nothing is due this week.');
});

it('answers a need in place, then reads the list again', async () => {
  api.fetchGovSection.mockResolvedValueOnce(section()).mockResolvedValueOnce(section({ needs: [] }));
  api.answerGovSectionNeed.mockResolvedValue({ answered: true, already: false, answeredAt: null, answeredAtCt: null });
  await act(async () => { root.render(<AdminGovSectionPage />); });
  await flush();
  const box = container.querySelector('textarea') as HTMLTextAreaElement;
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!;
  await act(async () => { setter.call(box, '14'); box.dispatchEvent(new Event('input', { bubbles: true })); });
  await act(async () => { (container.querySelector('form') as HTMLFormElement).dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
  await flush();
  expect(api.answerGovSectionNeed).toHaveBeenCalledWith(P, 'a', { value: '14' });
  expect(api.fetchGovSection).toHaveBeenCalledTimes(2);
  expect(container.textContent).toContain('Answered "How many staff?" for Alpha.');
});

it('a failed load says so', async () => {
  api.fetchGovSection.mockRejectedValue({ response: { status: 403, data: { error: 'You do not have access to this section.' } } });
  await act(async () => { root.render(<AdminGovSectionPage />); });
  await flush();
  expect(container.textContent).toContain('You do not have access to this section.');
});
