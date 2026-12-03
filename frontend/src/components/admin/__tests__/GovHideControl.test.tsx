import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';
import GovHideControl from '../GovHideControl';

/**
 * GovHideControl: hide asks for confirmation then flips to the hidden state; cancel does nothing; show-again does
 * not ask; a 403 explains itself; an unreadable visibility renders nothing. Uses the repo convention (createRoot +
 * act, no @testing-library/react installed).
 */
const mockFetchVis = jest.fn();
const mockSetVis = jest.fn();
jest.mock('../../../services/adminGovContractsApi', () => ({
  fetchGovVisibility: (...a: unknown[]) => mockFetchVis(...a),
  setGovVisibility: (...a: unknown[]) => mockSetVis(...a),
  errorMessage: (_e: unknown, fallback: string) => fallback,
}));

let container: HTMLDivElement;
let root: Root | null = null;

beforeEach(() => {
  jest.clearAllMocks();
  window.confirm = jest.fn(() => true);
  container = document.createElement('div');
  document.body.appendChild(container);
});

afterEach(async () => {
  await act(async () => { root?.unmount(); });
  container.remove();
  root = null;
});

const flush = async () => { await act(async () => { await Promise.resolve(); await Promise.resolve(); }); };

async function render() {
  await act(async () => {
    root = createRoot(container);
    root.render(<GovHideControl projectId="p1" />);
  });
  await flush();
}

async function clickButton() {
  const button = container.querySelector('button');
  if (!button) throw new Error('no button rendered');
  await act(async () => { button.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
  await flush();
}

describe('GovHideControl', () => {
  it('hides a visible contract after confirmation and shows the hidden badge', async () => {
    mockFetchVis.mockResolvedValue({ hidden: false });
    mockSetVis.mockResolvedValue({ hidden: true, changed: true });
    await render();
    expect(container.textContent).toContain('Hide from management');
    await clickButton();
    expect(window.confirm).toHaveBeenCalled();
    expect(mockSetVis).toHaveBeenCalledWith('p1', true);
    expect(container.querySelector('[data-testid="gov-hidden-badge"]')).not.toBeNull();
    expect(container.textContent).toContain('Show in management again');
  });

  it('does nothing when the confirmation is cancelled', async () => {
    mockFetchVis.mockResolvedValue({ hidden: false });
    (window.confirm as jest.Mock).mockReturnValue(false);
    await render();
    await clickButton();
    expect(mockSetVis).not.toHaveBeenCalled();
    expect(container.querySelector('[data-testid="gov-hidden-badge"]')).toBeNull();
  });

  it('shows a hidden contract again without asking', async () => {
    mockFetchVis.mockResolvedValue({ hidden: true });
    mockSetVis.mockResolvedValue({ hidden: false, changed: true });
    await render();
    expect(container.textContent).toContain('Show in management again');
    await clickButton();
    expect(window.confirm).not.toHaveBeenCalled();
    expect(mockSetVis).toHaveBeenCalledWith('p1', false);
    expect(container.textContent).toContain('Hide from management');
  });

  it('explains a 403 for a non-full admin', async () => {
    mockFetchVis.mockResolvedValue({ hidden: false });
    mockSetVis.mockRejectedValue({ response: { status: 403 } });
    await render();
    await clickButton();
    expect(container.querySelector('[role="alert"]')?.textContent).toBe('Only a full administrator can hide a contract.');
  });

  it('renders nothing when the visibility cannot be read', async () => {
    mockFetchVis.mockRejectedValue(new Error('offline'));
    await render();
    expect(mockFetchVis).toHaveBeenCalledWith('p1');
    expect(container.innerHTML).toBe('');
  });

  it('renders nothing (and does not throw) when the call returns no promise, as an automocked API does', async () => {
    mockFetchVis.mockReturnValue(undefined);
    await render();
    expect(container.innerHTML).toBe('');
  });

  it('renders nothing when the call throws synchronously', async () => {
    mockFetchVis.mockImplementation(() => { throw new Error('boom'); });
    await render();
    expect(container.innerHTML).toBe('');
  });
});
