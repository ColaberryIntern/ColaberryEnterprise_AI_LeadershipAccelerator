import { checkStatus, parseKeys, startCheckNow, MAX_KEYS } from '../govCheckNow';

const K = (n: number) => `gws:${String(n).padStart(8, '0')}-aaaa-4bbb-8ccc-${String(n).padStart(12, '0')}`;
const T = 'tenant-1';

type Row = { status: string; attempts: number; stale: boolean };
function deps(opts: { bundles?: Record<string, string>; rows?: Record<string, Row>; views?: Record<string, Record<string, unknown>>; failOn?: string } = {}) {
  const started: string[] = [];
  const ensured: string[] = [];
  const rows = { ...(opts.rows ?? {}) };
  return {
    started, ensured,
    d: {
      async newestBundle(_t: string, key: string) {
        if (key === opts.failOn) throw new TypeError('db down');
        return opts.bundles?.[key] ? { sha256: opts.bundles[key] } : null;
      },
      async vettingRow(_t: string, key: string) { return rows[key] ?? null; },
      async ensureRow(k: { qualificationKey: string }) { ensured.push(k.qualificationKey); rows[k.qualificationKey] = { status: 'queued', attempts: 0, stale: false }; },
      // The real start claims atomically: a second start of a row already running does nothing.
      start(k: { qualificationKey: string }) {
        const r = rows[k.qualificationKey];
        if (r && (r.status === 'queued' || r.stale)) { started.push(k.qualificationKey); rows[k.qualificationKey] = { status: 'running', attempts: r.attempts + 1, stale: false }; }
      },
      async view(_t: string, key: string) { return opts.views?.[key] ?? null; },
      maxAttempts: 3,
      today: () => '2026-12-08',
    },
  };
}

describe('govCheckNow.parseKeys', () => {
  it('accepts gws keys, folds duplicates and case', () => {
    expect(parseKeys([K(1), K(1).toUpperCase().replace('GWS', 'gws'), K(2)])).toEqual([K(1), K(2)]);
  });
  it('accepts a comma string', () => { expect(parseKeys(`${K(1)},${K(2)}`)).toEqual([K(1), K(2)]); });
  it('refuses empty, non-gws, and too many', () => {
    expect(parseKeys([])).toBeNull();
    expect(parseKeys(['gws:nope'])).toBeNull();
    expect(parseKeys('DROP TABLE')).toBeNull();
    expect(parseKeys(Array.from({ length: MAX_KEYS + 1 }, (_, i) => K(i + 1)))).toBeNull();
    expect(parseKeys(42)).toBeNull();
  });
});

describe('govCheckNow.startCheckNow', () => {
  it('starts queued and stuck rows, leaves done and fresh-running alone, reports no ZIP', async () => {
    const { d, started } = deps({
      bundles: { [K(1)]: 's1', [K(2)]: 's2', [K(3)]: 's3', [K(4)]: 's4' },
      rows: { [K(1)]: { status: 'completed', attempts: 1, stale: false }, [K(2)]: { status: 'queued', attempts: 1, stale: false },
        [K(3)]: { status: 'running', attempts: 1, stale: true }, [K(4)]: { status: 'running', attempts: 1, stale: false } },
    });
    const out = await startCheckNow(T, [K(1), K(2), K(3), K(4), K(5)], d);
    expect(out.map((r) => r.state)).toEqual(['done', 'started', 'started', 'checking', 'no_zip']);
    expect(started).toEqual([K(2), K(3)]);
  });
  it('creates the vetting row when a ZIP has none, then starts it', async () => {
    const { d, started, ensured } = deps({ bundles: { [K(1)]: 's1' } });
    expect((await startCheckNow(T, [K(1)], d))[0].state).toBe('started');
    expect(ensured).toEqual([K(1)]);
    expect(started).toEqual([K(1)]);
  });
  it('pressing twice runs each ZIP once (idempotent)', async () => {
    const { d, started } = deps({ bundles: { [K(1)]: 's1' }, rows: { [K(1)]: { status: 'queued', attempts: 0, stale: false } } });
    await startCheckNow(T, [K(1)], d);
    const second = await startCheckNow(T, [K(1)], d);
    expect(second[0].state).toBe('checking');
    expect(started).toEqual([K(1)]);
  });
  it('does not start a row with no attempts left', async () => {
    const { d, started } = deps({ bundles: { [K(1)]: 's1' }, rows: { [K(1)]: { status: 'queued', attempts: 3, stale: false } } });
    expect((await startCheckNow(T, [K(1)], d))[0].state).toBe('exhausted');
    expect(started).toEqual([]);
  });
  it('one failing bid does not stop the others', async () => {
    const { d, started } = deps({ bundles: { [K(1)]: 's1', [K(3)]: 's3' }, failOn: K(2) });
    const out = await startCheckNow(T, [K(1), K(2), K(3)], d);
    expect(out.map((r) => r.state)).toEqual(['started', 'failed', 'started']);
    expect(out[1].errorClass).toBe('TypeError');
    expect(started).toEqual([K(1), K(3)]);
  });
});

describe('govCheckNow.checkStatus', () => {
  it('bands each bid and sorts Recommended first, with days left', async () => {
    const { d } = deps({
      bundles: { [K(1)]: 's1', [K(2)]: 's2', [K(3)]: 's3' },
      views: {
        [K(1)]: { status: 'completed', verdict: 'pass', reason: 'Construction work.', opportunity: { title: 'Paving', agency: 'City', closeDate: '2026-12-10' } },
        [K(2)]: { status: 'completed', verdict: 'pursue', reason: 'AI build.', coveragePct: 80, opportunity: { title: 'Chatbot', agency: 'County', closeDate: '2026-12-20' } },
        [K(3)]: { status: 'running' },
      },
    });
    const out = await checkStatus(T, [K(1), K(2), K(3), K(4)], d);
    expect(out.map((r) => [r.key, r.band])).toEqual([[K(2), 'recommended'], [K(1), 'pass'], [K(3), 'checking'], [K(4), 'no_zip']]);
    expect(out[0]).toMatchObject({ title: 'Chatbot', agency: 'County', daysLeft: 12, coveragePct: 80 });
  });
  it('a read failure shows that bid as Checking with a reason, others unaffected', async () => {
    const { d } = deps({ bundles: { [K(1)]: 's1' }, views: { [K(1)]: { status: 'completed', verdict: 'pursue' } }, failOn: K(2) });
    const out = await checkStatus(T, [K(1), K(2)], d);
    expect(out[0].band).toBe('recommended');
    expect(out[1]).toMatchObject({ key: K(2), band: 'checking', errorClass: 'TypeError' });
  });
});
