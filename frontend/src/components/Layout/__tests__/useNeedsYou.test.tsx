import React from 'react';
import { createRoot, Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';
import { useNeedsYou, NEEDS_YOU_POLL_MS } from '../useNeedsYou';
import type { NeedsYouApiRow } from '../../../adminOs/needsYou';

// AN3.2 poll: loads at once, every 60 s while visible, stops while hidden, reloads when shown, keeps the last good
// counts on a failed load, and never polls when disabled.
const mockFetch = jest.fn<Promise<NeedsYouApiRow[]>, []>();
jest.mock('../../../services/needsYouApi', () => ({ fetchNeedsYou: () => mockFetch() }));

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let seen: Array<NeedsYouApiRow[] | null> = [];
function Probe({ on }: { on: boolean }) { seen.push(useNeedsYou(on)); return null; }

let visibility: DocumentVisibilityState = 'visible';
Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visibility });
const setVisible = async (v: DocumentVisibilityState) => {
  visibility = v;
  await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
};
const tick = async (ms: number) => { await act(async () => { jest.advanceTimersByTime(ms); }); };
const last = () => seen[seen.length - 1];

describe('useNeedsYou', () => {
  let root: Root; let host: HTMLDivElement;
  beforeEach(() => {
    jest.useFakeTimers(); visibility = 'visible'; seen = []; mockFetch.mockReset();
    jest.spyOn(console, 'debug').mockImplementation(() => undefined);
    host = document.createElement('div'); root = createRoot(host);
  });
  afterEach(() => { act(() => root.unmount()); jest.useRealTimers(); jest.restoreAllMocks(); });

  const mount = async (on = true) => { await act(async () => { root.render(<Probe on={on} />); }); };

  it('loads at once, then once per interval while visible', async () => {
    mockFetch.mockResolvedValue([{ key: 'lead_queue', count: 2 }]);
    await mount();
    expect(mockFetch).toHaveBeenCalledTimes(1);
    expect(last()).toEqual([{ key: 'lead_queue', count: 2 }]);
    await tick(NEEDS_YOU_POLL_MS - 1);
    expect(mockFetch).toHaveBeenCalledTimes(1);
    await tick(1);
    expect(mockFetch).toHaveBeenCalledTimes(2);
    await tick(NEEDS_YOU_POLL_MS * 3);
    expect(mockFetch).toHaveBeenCalledTimes(5);
  });

  it('stops while the tab is hidden and loads again the moment it is shown', async () => {
    mockFetch.mockResolvedValue([]);
    await mount();
    await setVisible('hidden');
    await tick(NEEDS_YOU_POLL_MS * 5);
    expect(mockFetch).toHaveBeenCalledTimes(1);
    await setVisible('visible');
    expect(mockFetch).toHaveBeenCalledTimes(2);
    await setVisible('visible'); // a repeated "visible" must not start a second timer
    await tick(NEEDS_YOU_POLL_MS);
    expect(mockFetch).toHaveBeenCalledTimes(3);
  });

  it('keeps the last good counts when a load fails, and logs it', async () => {
    mockFetch.mockResolvedValueOnce([{ key: 'lead_queue', count: 4 }]).mockRejectedValueOnce(new Error('Network Error'));
    await mount();
    await tick(NEEDS_YOU_POLL_MS);
    expect(mockFetch).toHaveBeenCalledTimes(2);
    expect(last()).toEqual([{ key: 'lead_queue', count: 4 }]);
    expect(console.debug).toHaveBeenCalledWith(expect.stringContaining('needs-you'), 'Network Error');
  });

  it('stays null (draws nothing) when the first load fails', async () => {
    mockFetch.mockRejectedValue(new Error('needs_you_contract_violation'));
    await mount();
    expect(last()).toBeNull();
  });

  it('never calls when disabled, and stops calling after unmount', async () => {
    mockFetch.mockResolvedValue([]);
    await mount(false);
    await tick(NEEDS_YOU_POLL_MS * 2);
    expect(mockFetch).not.toHaveBeenCalled();
    await mount(true);
    expect(mockFetch).toHaveBeenCalledTimes(1);
    act(() => root.unmount()); root = createRoot(host);
    await tick(NEEDS_YOU_POLL_MS * 2);
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });
});
