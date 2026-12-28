import { createTapSender, safeTarget, TAP_EAGER_AT, TAP_INTERVAL_MS } from '../aliCardTaps';

/**
 * SC8.2: the card's tap sender. Batching on a 3-second timer (or at once at 20 waiting), one retry on a network
 * failure or a 5xx then drop, sendBeacon on pagehide with a typed JSON Blob, a per-visit seq that survives a reload,
 * and key-only targets (typed text is dropped before it can cost the batch a 400).
 */
const SID = '5e550000-0000-4000-8000-000000000001';
const URL_ = `/api/ali/session/${SID}/events`;

function memoryStorage(): Pick<Storage, 'getItem' | 'setItem'> & { data: Record<string, string> } {
  const data: Record<string, string> = {};
  return { data, getItem: (k) => data[k] ?? null, setItem: (k, v) => { data[k] = v; } };
}
const bodyOf = (call: unknown[]): { taps: Array<{ seq: number; name: string; target?: string }> } => JSON.parse(String((call[1] as RequestInit).body));
const readBlob = (b: Blob): Promise<string> => new Promise((resolve) => { const r = new FileReader(); r.onload = () => resolve(String(r.result)); r.readAsText(b); });
const flushPromises = async (): Promise<void> => { for (let i = 0; i < 5; i += 1) await Promise.resolve(); };

beforeEach(() => { jest.useFakeTimers(); });
afterEach(() => { jest.useRealTimers(); });

describe('createTapSender', () => {
  it('batches taps and sends them after 3 seconds, in order, to the visit\'s events route', async () => {
    const fetchImpl = jest.fn(async (_u: string, _i: RequestInit) => ({ ok: true, status: 200 }));
    const s = createTapSender(SID, { fetchImpl, storage: memoryStorage(), base: '' });
    s.tap('tile_open', 'ai_training');
    s.tap('answer_sent');
    expect(fetchImpl).not.toHaveBeenCalled();
    jest.advanceTimersByTime(TAP_INTERVAL_MS);
    await flushPromises();
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(fetchImpl.mock.calls[0][0]).toBe(URL_);
    expect((fetchImpl.mock.calls[0][1] as RequestInit)).toMatchObject({ method: 'POST', keepalive: true, credentials: 'omit' });
    expect(bodyOf(fetchImpl.mock.calls[0])).toEqual({ taps: [{ seq: 1, name: 'tile_open', target: 'ai_training' }, { seq: 2, name: 'answer_sent' }] });
  });

  it(`sends at once when ${TAP_EAGER_AT} taps are waiting`, async () => {
    const fetchImpl = jest.fn(async (_u: string, _i: RequestInit) => ({ ok: true, status: 200 }));
    const s = createTapSender(SID, { fetchImpl, storage: memoryStorage(), base: '' });
    for (let i = 0; i < TAP_EAGER_AT; i += 1) s.tap('back');
    await flushPromises();
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(bodyOf(fetchImpl.mock.calls[0]).taps).toHaveLength(TAP_EAGER_AT);
  });

  it('retries once on a network failure, with the same batch, then drops it', async () => {
    const fetchImpl = jest.fn(async (_u: string, _i: RequestInit): Promise<{ ok: boolean; status: number }> => { throw new TypeError('Failed to fetch'); });
    const s = createTapSender(SID, { fetchImpl, storage: memoryStorage(), base: '', retryMs: 1000 });
    s.tap('tile_open');
    jest.advanceTimersByTime(TAP_INTERVAL_MS);
    await flushPromises();
    jest.advanceTimersByTime(1000);
    await flushPromises();
    jest.advanceTimersByTime(5000);
    await flushPromises();
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(bodyOf(fetchImpl.mock.calls[1])).toEqual(bodyOf(fetchImpl.mock.calls[0]));
  });

  it('retries once on a 5xx; a 400 is not retried', async () => {
    const five = jest.fn(async (_u: string, _i: RequestInit) => ({ ok: false, status: 503 }));
    const a = createTapSender(SID, { fetchImpl: five, storage: memoryStorage(), base: '', retryMs: 10 });
    a.tap('back');
    void a.flush();
    await flushPromises();
    jest.advanceTimersByTime(10);
    await flushPromises();
    const four = jest.fn(async (_u: string, _i: RequestInit) => ({ ok: false, status: 400 }));
    const b = createTapSender(SID, { fetchImpl: four, storage: memoryStorage(), base: '', retryMs: 10 });
    b.tap('back');
    void b.flush();
    await flushPromises();
    jest.advanceTimersByTime(100);
    await flushPromises();
    expect(five).toHaveBeenCalledTimes(2);
    expect(four).toHaveBeenCalledTimes(1);
  });

  it('pagehide: everything waiting goes out with sendBeacon as an application/json Blob; fetch is the fallback', async () => {
    const fetchImpl = jest.fn(async (_u: string, _i: RequestInit) => ({ ok: true, status: 200 }));
    const beacon = jest.fn((_u: string, _d: Blob) => true);
    const s = createTapSender(SID, { fetchImpl, beacon, storage: memoryStorage(), base: '' });
    s.tap('story_open', 'call-intent');
    s.flushOnHide();
    expect(beacon).toHaveBeenCalledTimes(1);
    const [url, blob] = beacon.mock.calls[0];
    expect(url).toBe(URL_);
    expect(blob.type).toBe('application/json');
    expect(JSON.parse(await readBlob(blob))).toEqual({ taps: [{ seq: 1, name: 'story_open', target: 'call-intent' }] });
    jest.advanceTimersByTime(TAP_INTERVAL_MS);
    await flushPromises();
    expect(fetchImpl).not.toHaveBeenCalled();

    const refused = jest.fn((_u: string, _d: Blob) => false);
    const t = createTapSender(SID, { fetchImpl, beacon: refused, storage: memoryStorage(), base: '' });
    t.tap('back');
    t.flushOnHide();
    await flushPromises();
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('seq continues across a reload of the same visit (localStorage), so a resend never reuses a number', async () => {
    const storage = memoryStorage();
    const fetchImpl = jest.fn(async (_u: string, _i: RequestInit) => ({ ok: true, status: 200 }));
    const first = createTapSender(SID, { fetchImpl, storage, base: '' });
    first.tap('tile_open'); first.tap('back');
    await first.flush();
    const second = createTapSender(SID, { fetchImpl, storage, base: '' });
    second.tap('story_open');
    await second.flush();
    expect(bodyOf(fetchImpl.mock.calls[1]).taps.map((t) => t.seq)).toEqual([3]);
  });

  it('typed text never leaves the page: a sentence, a name or an email as the target is dropped, the tap kept', async () => {
    const fetchImpl = jest.fn(async (_u: string, _i: RequestInit) => ({ ok: true, status: 200 }));
    const s = createTapSender(SID, { fetchImpl, storage: memoryStorage(), base: '' });
    s.tap('answer_sent', 'We run a construction company');
    s.tap('exchange_sent', 'dana@example.com');
    await s.flush();
    expect(bodyOf(fetchImpl.mock.calls[0]).taps).toEqual([{ seq: 1, name: 'answer_sent' }, { seq: 2, name: 'exchange_sent' }]);
    expect(safeTarget('construction.change_order_capture')).toBe('construction.change_order_capture');
    expect(safeTarget('a'.repeat(121))).toBeUndefined();
  });

  it('after dispose nothing is queued or sent', async () => {
    const fetchImpl = jest.fn(async (_u: string, _i: RequestInit) => ({ ok: true, status: 200 }));
    const s = createTapSender(SID, { fetchImpl, storage: memoryStorage(), base: '' });
    s.tap('back');
    s.dispose();
    s.tap('back');
    jest.advanceTimersByTime(TAP_INTERVAL_MS * 2);
    await flushPromises();
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});
