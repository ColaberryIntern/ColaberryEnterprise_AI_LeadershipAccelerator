const m = { query: jest.fn() };
jest.mock('../../../config/database', () => ({
  sequelize: { query: (...a: unknown[]) => m.query(...a) },
}));

import {
  finishRun,
  getAssignedMap,
  getIngestionHealth,
  getRecentRuns,
  startRun,
} from '../revenueIngestionService';

/**
 * R5 - whether an empty timeline may call itself a measured zero.
 *
 * `zeroIsTrustworthy` is one boolean that the entire Revenue Room now leans on: every
 * initiative's drill-down defers to it before claiming a measured zero. There are six states
 * that can produce it and only one of them is allowed to say yes, so each is asserted
 * separately rather than through a single happy-path call.
 */
const RUN = {
  id: 'r1',
  source_system: 'basecamp_todo',
  trigger: 'cron',
  status: 'success',
  considered: 8368,
  matched: 256,
  created_links: 256,
  already_linked: 0,
  blocked_by_unlink: 0,
  rejected: 0,
  skipped: { trashed: 2, undeclared_container: 8110, unusable_row: 0 },
  unmatched_containers: [{ kind: 'todolist', id: 'L9', label: 'Big', todoCount: 77, latestAt: null }],
  correlation_id: 'c1',
  error_class: null,
  error_summary: null,
  started_at: new Date('2026-11-29T18:00:00Z'),
  completed_at: new Date('2026-11-29T18:00:09Z'),
};

/** The table-exists probe answers first, then the data query. */
const dbHas = (tableExists: boolean, rows: unknown[] = []) => {
  m.query.mockReset();
  m.query.mockImplementation((sql: string) => {
    if (String(sql).includes('information_schema.tables')) {
      return Promise.resolve([{ n: tableExists ? 1 : 0 }]);
    }
    return Promise.resolve(rows);
  });
};

beforeEach(() => jest.clearAllMocks());

describe('a missing run table is not an absence of runs', () => {
  it('reports absent, refuses to trust a zero, and says why', async () => {
    dbHas(false);
    const h = await getIngestionHealth();
    expect(h.state).toBe('absent');
    expect(h.zeroIsTrustworthy).toBe(false);
    expect(h.note).toContain('not present in this database');
    expect(h.latest).toBeNull();
  });

  it('does not try to open a run row against a table that is not there', async () => {
    dbHas(false);
    expect(await startRun('basecamp_todo', 'cron', 'c1')).toBeNull();
  });

  it('returns no recent runs rather than throwing', async () => {
    dbHas(false);
    expect(await getRecentRuns()).toEqual([]);
  });

  it('falls back to the seeded map when the declaration table is absent', async () => {
    // Safe by design: with no stored declarations the three seeded ones still stand, so a
    // database missing this table under-links rather than linking wrongly.
    dbHas(false);
    expect(await getAssignedMap()).toEqual([]);
  });
});

describe('each run status decides whether a zero can be trusted', () => {
  it('trusts a zero only after a clean success', async () => {
    dbHas(true, [RUN]);
    const h = await getIngestionHealth();
    expect(h.zeroIsTrustworthy).toBe(true);
    expect(h.note).toBeNull();
    expect(h.latest?.createdLinks).toBe(256);
  });

  it('refuses a zero when the last run FAILED, naming the error class', async () => {
    dbHas(true, [{ ...RUN, status: 'failed', error_class: 'UpstreamUnavailable' }]);
    const h = await getIngestionHealth();
    expect(h.zeroIsTrustworthy).toBe(false);
    expect(h.note).toContain('FAILED');
    expect(h.note).toContain('UpstreamUnavailable');
    expect(h.note).toContain('may be a gap');
  });

  /**
   * The one most easily got wrong. A partial run linked most of what it found, so the counts
   * look healthy; but some evidence that exists is not linked, and a zero beside it is not a
   * measurement.
   */
  it('refuses a zero on a PARTIAL run, and says what was refused', async () => {
    dbHas(true, [{ ...RUN, status: 'partial', rejected: 56, matched: 256 }]);
    const h = await getIngestionHealth();
    expect(h.zeroIsTrustworthy).toBe(false);
    expect(h.note).toContain('56 of 256');
  });

  it('refuses a zero while a run is still going', async () => {
    dbHas(true, [{ ...RUN, status: 'running', completed_at: null }]);
    const h = await getIngestionHealth();
    expect(h.zeroIsTrustworthy).toBe(false);
    expect(h.note).toContain('has not');
  });

  it('refuses a zero when the table exists but holds no run at all', async () => {
    dbHas(true, []);
    const h = await getIngestionHealth();
    expect(h.state).toBe('ready');
    expect(h.latest).toBeNull();
    expect(h.zeroIsTrustworthy).toBe(false);
    expect(h.note).toContain('never run');
  });
});

describe('reading a run row back', () => {
  it('carries the undeclared containers the run recorded', async () => {
    dbHas(true, [RUN]);
    const h = await getIngestionHealth();
    expect(h.latest?.unmatchedContainers).toHaveLength(1);
    expect(h.latest?.unmatchedContainers[0].todoCount).toBe(77);
  });

  it('defaults a null jsonb to an empty collection, not to undefined', async () => {
    // A row written before the column existed. `undefined` here would crash the panel's
    // `.map`, turning an old row into a broken page.
    dbHas(true, [{ ...RUN, skipped: null, unmatched_containers: null }]);
    const h = await getIngestionHealth();
    expect(h.latest?.skipped).toEqual({});
    expect(h.latest?.unmatchedContainers).toEqual([]);
  });

  it('serializes timestamps as ISO strings', async () => {
    dbHas(true, [RUN]);
    const h = await getIngestionHealth();
    expect(h.latest?.startedAt).toBe('2026-11-29T18:00:00.000Z');
    expect(h.latest?.completedAt).toBe('2026-11-29T18:00:09.000Z');
  });

  it('keeps a null completed_at null rather than inventing a finish time', async () => {
    dbHas(true, [{ ...RUN, status: 'running', completed_at: null }]);
    expect((await getIngestionHealth()).latest?.completedAt).toBeNull();
  });
});

describe('closing a run row never costs the run', () => {
  it('does nothing when there was no row to close', async () => {
    dbHas(true);
    await finishRun(null, {
      status: 'success', considered: 0, matched: 0, createdLinks: 0, alreadyLinked: 0,
      blockedByUnlink: 0, rejected: 0, skipped: {}, unmatchedContainers: [],
    });
    expect(m.query).not.toHaveBeenCalled();
  });

  /**
   * A bookkeeping failure must not fail the ingestion. The links are already written at this
   * point; throwing here would turn a successful run into an apparent crash.
   */
  it('swallows a write failure rather than throwing', async () => {
    m.query.mockReset();
    m.query.mockRejectedValue(new Error('db down'));
    await expect(finishRun('r1', {
      status: 'success', considered: 1, matched: 1, createdLinks: 1, alreadyLinked: 0,
      blockedByUnlink: 0, rejected: 0, skipped: {}, unmatchedContainers: [],
    })).resolves.toBeUndefined();
  });

  it('truncates a long error summary so the column stays readable', async () => {
    m.query.mockReset();
    m.query.mockResolvedValue([]);
    await finishRun('r1', {
      status: 'failed', considered: 0, matched: 0, createdLinks: 0, alreadyLinked: 0,
      blockedByUnlink: 0, rejected: 0, skipped: {}, unmatchedContainers: [],
      errorSummary: 'x'.repeat(900),
    });
    const replacements = m.query.mock.calls[0][1].replacements;
    expect(replacements.errorSummary).toHaveLength(500);
  });
});

describe('stored declarations', () => {
  it('reads a stored row as an assigned entry with a numeric confidence', async () => {
    // NUMERIC arrives from pg as a STRING. Left as one, the spine's 0-to-1 comparison
    // silently fails and every link from that declaration is rejected.
    dbHas(true, [{
      container_kind: 'project',
      container_id: '47477101',
      label: 'Anthropic Partner Network',
      initiative_type: 'hypothesis',
      initiative_key: 'hypothesis_partner_delivered',
      relation: 'produced',
      confidence: '0.90',
      evidence: 'a named partner network with onboarding work in flight',
      assigned_by: 'ali@colaberry.com',
    }]);
    const [entry] = await getAssignedMap();
    expect(typeof entry.confidence).toBe('number');
    expect(entry.confidence).toBe(0.9);
    expect(entry.source).toBe('assigned');
    expect(entry.assignedBy).toBe('ali@colaberry.com');
  });
});
