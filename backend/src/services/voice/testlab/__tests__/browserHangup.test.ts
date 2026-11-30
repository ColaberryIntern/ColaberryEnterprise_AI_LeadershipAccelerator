import { scheduleHangup } from '../browserHangup';

// AB3.4: the server side of a browser test's time limit.
describe('scheduleHangup', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('hangs the call up through Twilio exactly when the limit runs out, not before', async () => {
    const hangup = jest.fn(async () => undefined);
    const logs: Record<string, unknown>[] = [];
    scheduleHangup('CA' + 'a'.repeat(32), 120, 'call-1', (l) => logs.push(l), hangup);
    jest.advanceTimersByTime(119_999);
    expect(hangup).not.toHaveBeenCalled();
    jest.advanceTimersByTime(1);
    expect(hangup).toHaveBeenCalledWith('CA' + 'a'.repeat(32));
    await Promise.resolve(); await Promise.resolve();
    expect(logs).toContainEqual(expect.objectContaining({ event: 'voice_browser_time_limit', call_id: 'call-1', seconds: 120 }));
  });

  it('a failed hang-up is logged with its class, never thrown', async () => {
    const hangup = jest.fn(async () => { throw Object.assign(new Error('twilio down'), { name: 'UpstreamUnavailable' }); });
    const logs: Record<string, unknown>[] = [];
    scheduleHangup('CA' + 'b'.repeat(32), 10, 'call-2', (l) => logs.push(l), hangup);
    jest.advanceTimersByTime(10_000);
    await Promise.resolve(); await Promise.resolve();
    expect(logs).toContainEqual(expect.objectContaining({ event: 'voice_browser_time_limit_failed', error_class: 'UpstreamUnavailable' }));
  });
});
