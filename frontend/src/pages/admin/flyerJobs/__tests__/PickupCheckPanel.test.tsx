import React from 'react';
import { createRoot, Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';
import { getPickupCall, startPickupTest, type Job, type PickupCall } from '../../../../services/flyerJobApi';
import { boxReadyMessage, isRunning, missingForPickup, WATCH_MS } from '../boxReady';
import PickupCheckPanel from '../PickupCheckPanel';

jest.mock('../../../../services/flyerJobApi', () => ({ ...jest.requireActual('../../../../services/flyerJobApi'), getPickupCall: jest.fn(), startPickupTest: jest.fn() }));
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const PICKUP = { name: 'Sam Sample', store: 'Test print shop', address: '1 Sample St', order_ref: 'FX-4815', notes: null };
const JOB: Job = { id: '0f1e0000-0000-4000-8000-00000000a001', name: 'Round 1', status: 'open', paid_at: null, created_at: '2027-01-02T15:00:00.000Z', area: null, budget_cents: null, pickup: PICKUP };
const READY: PickupCall = { live_calls: false, blocked: null, script: { version: 1, status: 'published' }, last_call: null };
const call = (state: string, at = new Date().toISOString()) => ({ id: '00000000-0000-4000-8000-000000000001', state, error_class: null, created_at: at, ended_at: null });

let box: HTMLDivElement;
let root: Root;
const flush = async () => { await act(async () => { await Promise.resolve(); }); await act(async () => { await Promise.resolve(); }); };
async function show(job: Job = JOB) {
  box = document.createElement('div');
  document.body.appendChild(box);
  root = createRoot(box);
  await act(async () => { root.render(<PickupCheckPanel job={job} />); });
  await flush();
}
const button = (label: string) => Array.from(box.querySelectorAll('button')).find((b) => b.textContent === label) as HTMLButtonElement;
const click = async (b: HTMLButtonElement) => { await act(async () => { b.click(); }); await flush(); };
afterEach(() => { act(() => { root?.unmount(); }); box?.remove(); jest.useRealTimers(); jest.resetAllMocks(); });

describe('the box-ready message', () => {
  it('carries the saved pickup details and leaves out empty lines', () => {
    expect(boxReadyMessage(JOB)).toBe(['Hi! Your box of flyers is ready to pick up.', 'Shop: Test print shop', 'Where: 1 Sample St', 'Order number: FX-4815', 'Name on the order: Sam Sample',
      'Once you have the box, open your job link to see each stop. Thank you!'].join('\n'));
    expect(missingForPickup({ pickup: { ...PICKUP, order_ref: ' ', name: null } })).toEqual(['order reference', 'pickup name']);
  });
  it('turns a shop saved as a map point into a link', () => {
    expect(boxReadyMessage({ pickup: { ...PICKUP, address: 'Map: 33.01, -96.7' } })).toContain('Where: https://www.google.com/maps/search/?api=1&query=33.01,-96.7');
  });
  it('copies the text as edited, and says so when the browser refuses', async () => {
    (getPickupCall as jest.Mock).mockResolvedValue(READY);
    const writeText = jest.fn().mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('denied'));
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    await show();
    const ta = box.querySelector('textarea') as HTMLTextAreaElement;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(ta, 'Edited text');
      ta.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await click(button('Copy message'));
    expect(writeText).toHaveBeenCalledWith('Edited text');
    expect(box.textContent).toContain('Copied. Paste it into the TaskRabbit chat.');
    await click(button('Copy message'));
    expect(box.textContent).toContain('would not copy it');
  });
});

describe('the test call', () => {
  it('says shop calls are off, starts one call, and follows it until it ends', async () => {
    jest.useFakeTimers();
    (getPickupCall as jest.Mock).mockResolvedValueOnce(READY).mockResolvedValueOnce({ ...READY, last_call: call('ringing') }).mockResolvedValue({ ...READY, last_call: call('completed') });
    (startPickupTest as jest.Mock).mockResolvedValue({ call_id: 'x' });
    await show();
    expect(box.textContent).toContain('Calls to shops are off.');
    await click(button('Call my test number'));
    expect(startPickupTest).toHaveBeenCalledWith(JOB.id, null);
    expect(box.textContent).toContain('Ringing the test number...');
    expect(button('Calling...').disabled).toBe(true);
    await act(async () => { jest.advanceTimersByTime(4000); });
    await flush();
    expect(box.textContent).toContain('The test call finished.');
    const reads = (getPickupCall as jest.Mock).mock.calls.length;
    await act(async () => { jest.advanceTimersByTime(20000); });
    expect((getPickupCall as jest.Mock).mock.calls).toHaveLength(reads); // stops asking once it ended
  });
  it('is off with the reason when the server says it cannot start', async () => {
    (getPickupCall as jest.Mock).mockResolvedValue({ ...READY, script: null, blocked: 'The call script is not set up in Voice Studio yet.' });
    await show();
    expect(button('Call my test number').disabled).toBe(true);
    expect(box.textContent).toContain('not set up in Voice Studio yet');
  });
  it('shows a refusal in the words of the server', async () => {
    (getPickupCall as jest.Mock).mockResolvedValue(READY);
    (startPickupTest as jest.Mock).mockRejectedValue({ response: { status: 403, data: { error: 'It is outside calling hours. Try again during the day.' } } });
    await show();
    await click(button('Call my test number'));
    expect(box.querySelector('[role="alert"]')?.textContent).toContain('outside calling hours');
  });
  it('stops watching a call that never reported an end', () => {
    const now = Date.now();
    expect(isRunning(call('ringing', new Date(now).toISOString()), now)).toBe(true);
    expect(isRunning(call('ringing', new Date(now - WATCH_MS).toISOString()), now)).toBe(false);
  });
});
