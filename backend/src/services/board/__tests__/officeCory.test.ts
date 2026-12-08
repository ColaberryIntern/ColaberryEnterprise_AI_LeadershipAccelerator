import { corySendState, CoryRefused, isTransient, sendToCory, type ClaimRow, type CoryDeps, type CoryReply, type CorySendStore } from '../officeCory';

/** WC1.3: Cory from the office: one run per client id, timeout keeps the claim, capped retry on transient errors only. */
const A = 'ali@colaberry.com', ID = '11111111-1111-4111-8111-111111111111';

function memStore(): CorySendStore & { rows: Map<string, ClaimRow> } {
  const rows = new Map<string, ClaimRow>();
  return {
    rows,
    async claim(id, email) { if (rows.has(id)) return false; rows.set(id, { email, reply: null, error: null }); return true; },
    async get(id) { const r = rows.get(id); return r ? { ...r } : null; },
    async settle(id, reply, error) { const r = rows.get(id); if (r) rows.set(id, { ...r, reply, error }); },
    async release(id) { rows.delete(id); },
  };
}
const deferred = <T>() => { let resolve!: (v: T) => void, reject!: (e: unknown) => void; const p = new Promise<T>((a, b) => { resolve = a; reject = b; }); return { p, resolve, reject }; };
const deps = (o: Partial<CoryDeps> & { store?: CorySendStore } = {}): CoryDeps & { store: ReturnType<typeof memStore> } => ({
  store: memStore(), run: jest.fn(async (c: string) => ({ message: 'reply to ' + c })), sleep: jest.fn(async () => undefined), timeoutMs: 50, log: jest.fn(), ...o,
} as CoryDeps & { store: ReturnType<typeof memStore> });
const tick = () => new Promise((r) => setImmediate(r));

describe('sendToCory', () => {
  it('runs once and returns the reply', async () => {
    const d = deps();
    expect(await sendToCory(A, ID, 'my day', d)).toEqual({ state: 'done', reply: { message: 'reply to my day' }, duplicate: false });
    expect(d.run).toHaveBeenCalledTimes(1);
  });

  it('the same client id twice within a second runs Cory once; both carry the same reply', async () => {
    const d = deps(), gate = deferred<CoryReply>();
    (d.run as jest.Mock).mockImplementationOnce(() => gate.p);
    const first = sendToCory(A, ID, 'hi', d), second = sendToCory(A, ID, 'hi', d);
    gate.resolve({ message: 'hello' });
    const [a, b] = [await first, await second];
    expect(a).toEqual({ state: 'done', reply: { message: 'hello' }, duplicate: false });
    expect(b).toEqual({ state: 'working' }); // the second arrived while the first was in flight: no second run
    expect(await sendToCory(A, ID, 'hi', d)).toEqual({ state: 'done', reply: { message: 'hello' }, duplicate: true });
    expect(d.run).toHaveBeenCalledTimes(1);
  });

  it('timeout: answers working, KEEPS the claim in flight, a re-send does not run Cory again, and the poll returns the reply once it lands', async () => {
    const d = deps({ timeoutMs: 10 }), gate = deferred<CoryReply>();
    (d.run as jest.Mock).mockImplementationOnce(() => gate.p);
    expect(await sendToCory(A, ID, 'slow', d)).toEqual({ state: 'working' });
    expect(d.store.rows.get(ID)).toEqual({ email: A, reply: null, error: null }); // still claimed
    expect(await sendToCory(A, ID, 'slow', d)).toEqual({ state: 'working' });
    expect(await corySendState(A, ID, d.store)).toEqual({ state: 'working' });
    expect(d.run).toHaveBeenCalledTimes(1);
    gate.resolve({ message: 'late answer' }); await tick(); await tick();
    expect(await corySendState(A, ID, d.store)).toEqual({ state: 'done', reply: { message: 'late answer' }, duplicate: true });
    expect(d.run).toHaveBeenCalledTimes(1);
  });

  it('a transient database error is retried once after the delay, then succeeds', async () => {
    const d = deps();
    (d.run as jest.Mock).mockRejectedValueOnce(Object.assign(new Error('conn'), { name: 'SequelizeConnectionError' }));
    expect((await sendToCory(A, ID, 'x', d)).state).toBe('done');
    expect(d.run).toHaveBeenCalledTimes(2); expect(d.sleep).toHaveBeenCalledWith(1000);
  });

  it('two transient errors fail after exactly 2 calls; a non-transient error fails after 1; the next send retries', async () => {
    const d = deps(), reset = Object.assign(new Error('reset'), { code: 'ECONNRESET' });
    (d.run as jest.Mock).mockRejectedValueOnce(reset).mockRejectedValueOnce(reset);
    expect(await sendToCory(A, ID, 'x', d)).toMatchObject({ state: 'failed', errorClass: 'Error' });
    expect(d.run).toHaveBeenCalledTimes(2);
    const d2 = deps(); (d2.run as jest.Mock).mockRejectedValueOnce(new TypeError('bug'));
    expect(await sendToCory(A, ID, 'x', d2)).toMatchObject({ state: 'failed', errorClass: 'TypeError' });
    expect(d2.run).toHaveBeenCalledTimes(1);
    expect(await sendToCory(A, ID, 'x', d2)).toEqual({ state: 'done', reply: { message: 'reply to x' }, duplicate: false }); // released and re-run once
    expect(d2.run).toHaveBeenCalledTimes(2);
  });

  it("someone else's client id is refused (409) and never runs Cory", async () => {
    const d = deps(); await sendToCory(A, ID, 'x', d);
    await expect(sendToCory('kes@colaberry.com', ID, 'x', d)).rejects.toBeInstanceOf(CoryRefused);
    expect(await corySendState('kes@colaberry.com', ID, d.store)).toBeNull();
    expect(d.run).toHaveBeenCalledTimes(1);
  });
});

describe('isTransient', () => {
  it('only connection errors and network errnos', () => {
    expect(isTransient(Object.assign(new Error(), { name: 'SequelizeConnectionRefusedError' }))).toBe(true);
    expect(isTransient(Object.assign(new Error(), { cause: { code: 'ETIMEDOUT' } }))).toBe(true);
    expect(isTransient(new TypeError('x'))).toBe(false);
    expect(isTransient(Object.assign(new Error(), { name: 'SequelizeValidationError' }))).toBe(false);
    expect(isTransient(null)).toBe(false);
  });
});
