import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import FailuresTab, { centralTime } from '../FailuresTab';
import { getFailures, type FailuresPage } from '../../../../../services/platformOperationsApi';

/**
 * The Failures tab renders what the backend settled, says so when the read fails, and offers
 * no control that could change a failure (view-only, BC 10587657626).
 */

jest.mock('../../../../../services/platformOperationsApi', () => ({
  getFailures: jest.fn(),
}));

const mockGetFailures = getFailures as jest.MockedFunction<typeof getFailures>;

const PAGE: FailuresPage = {
  generated_at: '2026-12-13T18:00:00.000Z',
  days: 30,
  source: 'all',
  limit: 100,
  counts: { agent_run: 1, dead_letter: 1, campaign_error: 0 },
  items: [
    {
      source: 'agent_run', id: 'run-1', job: 'LeadScoringAgent', at: '2026-12-13T16:00:00.000Z',
      error_text: 'connect ETIMEDOUT', error_text_truncated: false, error_class: 'TimeoutError',
      run_ref: 'trace-abc', detail: 'action: score_leads', stack_trace: 'Error: x\n at y', resolved: null,
    },
    {
      source: 'dead_letter', id: 'dl-1', job: 'briefingCron', at: '2026-12-12T16:00:00.000Z',
      error_text: 'Mandrill 500', error_text_truncated: true, error_class: 'UpstreamUnavailable',
      run_ref: 'dl-1', detail: '3 consecutive failures', stack_trace: null, resolved: false,
    },
  ],
};

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  mockGetFailures.mockReset();
  container = document.createElement('div');
  document.body.appendChild(container);
  act(() => {
    root = createRoot(container);
  });
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

/** Render, then let the mocked read settle. */
async function renderTab(): Promise<void> {
  await act(async () => {
    root.render(<FailuresTab />);
  });
  await act(async () => {
    await Promise.resolve();
  });
}

const rows = () => container.querySelectorAll('[data-testid="failure-row"]');

describe('FailuresTab', () => {
  it('lists each failure with job, time, error text and run reference', async () => {
    mockGetFailures.mockResolvedValue(PAGE);
    await renderTab();
    expect(rows()).toHaveLength(2);
    const text = container.textContent ?? '';
    expect(text).toContain('LeadScoringAgent');
    expect(text).toContain('connect ETIMEDOUT');
    expect(text).toContain('trace-abc');
    expect(text).toContain('Dec 13, 2026, 10:00 AM CT');
    expect(text).toContain('cut here');
    expect(text).toContain('Showing all 2.');
    expect(mockGetFailures).toHaveBeenCalledWith({ days: 30, source: 'all' });
  });

  it('offers no control beyond refreshing the read', async () => {
    mockGetFailures.mockResolvedValue(PAGE);
    await renderTab();
    const buttons = Array.from(container.querySelectorAll('button')).map((b) => b.textContent);
    expect(buttons).toEqual(['Refresh']);
  });

  it('says the read failed instead of showing an empty list', async () => {
    mockGetFailures.mockRejectedValue({ response: { data: { error: 'The failure records could not be read.' } } });
    await renderTab();
    const text = container.textContent ?? '';
    expect(text).toContain('This page cannot tell you what broke');
    expect(text).toContain('The failure records could not be read.');
    expect(rows()).toHaveLength(0);
  });

  it('says plainly when nothing failed', async () => {
    mockGetFailures.mockResolvedValue({ ...PAGE, counts: { agent_run: 0, dead_letter: 0, campaign_error: 0 }, items: [] });
    await renderTab();
    expect(container.textContent).toContain('No failures were recorded in this window.');
  });

  it('says when the list is capped', async () => {
    mockGetFailures.mockResolvedValue({ ...PAGE, counts: { agent_run: 40, dead_letter: 1, campaign_error: 0 } });
    await renderTab();
    expect(container.textContent).toContain('Showing the newest 2 of 41');
  });

  it('prints times in Central', () => {
    expect(centralTime('2026-12-13T16:00:00.000Z')).toBe('Dec 13, 2026, 10:00 AM CT');
  });
});
