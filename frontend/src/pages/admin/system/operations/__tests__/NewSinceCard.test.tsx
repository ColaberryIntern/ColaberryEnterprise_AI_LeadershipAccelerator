import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import NewSinceCard, { weekAgo } from '../NewSinceCard';
import { getCoverageNewSince, type CoverageNewSince } from '../../../../../services/platformOperationsApi';

/** "New since last look" renders what the backend settled, says so when it cannot read, and has no write control. */

jest.mock('../../../../../services/platformOperationsApi', () => ({ getCoverageNewSince: jest.fn() }));
const mockGet = getCoverageNewSince as jest.MockedFunction<typeof getCoverageNewSince>;

const BASE: CoverageNewSince = {
  since: '2026-12-14', latest_snapshot: '2026-12-21', baseline_snapshot: '2026-12-13', tracking_since: '2026-12-01',
  missing_days: [], totals: { timer_sites: 145, untracked_sites: 92, silent_rows: 2 },
  new_unwatched: [], new_silent: [], recovered: [],
};

let container: HTMLDivElement;
let root: Root;
beforeEach(() => { container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container); mockGet.mockReset(); });
afterEach(() => { act(() => root.unmount()); container.remove(); });

async function render(): Promise<void> {
  await act(async () => { root.render(<NewSinceCard />); });
  await act(async () => { await Promise.resolve(); });
}

it('defaults the date to a week ago and asks the backend for it', async () => {
  mockGet.mockResolvedValue(BASE);
  await render();
  expect(mockGet).toHaveBeenCalledWith(weekAgo());
  expect((container.querySelector('input[type="date"]') as HTMLInputElement).value).toBe(weekAgo());
});

it('weekAgo is seven calendar days back, across a month boundary', () => {
  expect(weekAgo(new Date(2026, 0, 3))).toBe('2025-12-27');
});

it('says nothing is new when nothing changed', async () => {
  mockGet.mockResolvedValue(BASE);
  await render();
  expect(container.textContent).toContain('Nothing new since 2026-12-14.');
});

it('lists each change with its location and first-seen wording', async () => {
  mockGet.mockResolvedValue({
    ...BASE,
    missing_days: ['2026-12-17'],
    new_unwatched: [{ kind: 'unwatched_timer', key: 'k', label: 'unnamed', location: 'backend/src/a.ts:4', schedule: '0 1 * * *', first_seen: '2026-12-18', first_seen_exact: false }],
    new_silent: [{ kind: 'silent_row', key: 'Daily', label: 'Daily', location: null, schedule: '0 5 * * *', first_seen: '2026-12-16', first_seen_exact: true }],
    recovered: [{ kind: 'silent_row', key: 'Back', label: 'Back', location: null, last_seen: '2026-12-13' }],
  });
  await render();
  const t = container.textContent ?? '';
  expect(t).toContain('backend/src/a.ts:4');
  expect(t).toContain('first seen on or before 2026-12-18');
  expect(t).toContain('first seen 2026-12-16');
  expect(t).toContain('recovered');
  expect(t).toContain('No snapshot on 2026-12-17');
});

it('says when no snapshot exists yet', async () => {
  mockGet.mockResolvedValue({ ...BASE, latest_snapshot: null, tracking_since: null, totals: null });
  await render();
  expect(container.textContent).toContain('No snapshot has been taken yet');
});

it('says the read failed rather than showing an empty panel', async () => {
  mockGet.mockRejectedValue({ response: { data: { error: 'The coverage history could not be read' } } });
  await render();
  expect(container.querySelector('[role="alert"]')?.textContent).toContain('could not be read');
  expect(container.textContent).not.toContain('Nothing new');
});

it('offers no button that could change anything', async () => {
  mockGet.mockResolvedValue(BASE);
  await render();
  expect(container.querySelectorAll('button')).toHaveLength(0);
});
