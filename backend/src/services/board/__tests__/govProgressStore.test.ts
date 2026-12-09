jest.mock('../govRetired', () => ({
  sqlRetiredIds: jest.fn(),
  withoutRetired: jest.fn(async <T,>(items: readonly T[], idOf: (i: T) => string, read: (ids: string[]) => Promise<string[]>) => {
    const gone = new Set(await read(items.map(idOf)));
    return items.filter((i) => !gone.has(idOf(i)));
  }),
}));

import { progressStore, defaultProgressDeps, resetProgressSchema, CURSOR_DDL } from '../govProgressStore';
import { sqlRetiredIds } from '../govRetired';

/** GP4 store: which contracts count as in progress, the lazy cursor table, the activity readers (titles and first names
 * only, never document content), and the kill switch. A fake query function stands in for Postgres. */
type Call = { sql: string; rep: Record<string, unknown> };
function fakeQ(answer: (sql: string, rep: Record<string, unknown>) => unknown[] | Error) {
  const calls: Call[] = [];
  const q = async <T,>(sql: string, rep: Record<string, unknown>): Promise<T[]> => {
    calls.push({ sql, rep });
    const a = answer(sql, rep);
    if (a instanceof Error) throw a;
    return a as T[];
  };
  return { q, calls };
}
const PID = '11111111-1111-4111-8111-111111111111';

beforeEach(() => { resetProgressSchema(); (sqlRetiredIds as jest.Mock).mockReset().mockResolvedValue([]); });

describe('contracts(): in progress = a gov ticket, not submitted, outcome still pending, not retired', () => {
  it('an existing submission row whose outcome is the column default (pending) still counts', async () => {
    const { q, calls } = fakeQ(() => [{ project_id: PID, title: 'Fairfax', ticket_id: '9', bucket: '100', todo_id: '200' }]);
    const out = await progressStore(q).contracts();
    expect(out).toEqual([{ projectId: PID, title: 'Fairfax', ticket: { id: '9', bucket: '100', todoId: '200' } }]);
    expect(calls[0].sql).toContain("COALESCE(s.outcome, 'pending') = 'pending'");
    expect(calls[0].sql).not.toMatch(/s\.outcome IS NULL/);
    expect(calls[0].sql).toContain('s.externally_submitted_at IS NULL');
    expect(calls[0].sql).toContain("t.subject_type = 'gov'");
    expect(calls[0].sql).toMatch(/LIMIT \d+/);
  });
  it('a retired contract drops out', async () => {
    (sqlRetiredIds as jest.Mock).mockResolvedValue([PID]);
    const { q } = fakeQ(() => [{ project_id: PID, title: 'Old', ticket_id: '9', bucket: '1', todo_id: '2' }]);
    expect(await progressStore(q).contracts()).toEqual([]);
  });
});

describe('the cursor table', () => {
  it('is created once (lazily) and a missing row reads as null', async () => {
    const { q, calls } = fakeQ(() => []);
    const s = progressStore(q);
    expect(await s.cursor(PID)).toBeNull();
    expect(await s.cursor(PID)).toBeNull();
    expect(calls.filter((c) => c.sql === CURSOR_DDL)).toHaveLength(1);
  });
  it('a failed CREATE is retried on the next call, not cached as done', async () => {
    let fail = true;
    const { q, calls } = fakeQ((sql) => (sql === CURSOR_DDL && fail ? new Error('db down') : []));
    const s = progressStore(q);
    await expect(s.cursor(PID)).rejects.toThrow('db down');
    fail = false;
    expect(await s.cursor(PID)).toBeNull();
    expect(calls.filter((c) => c.sql === CURSOR_DDL)).toHaveLength(2);
  });
  it('maps a row to ISO times, a tab list and a failure count', async () => {
    const { q } = fakeQ((sql) => (sql.startsWith('SELECT last_scan_at')
      ? [{ last_scan_at: '2026-12-08 15:00:00+00', last_activity_at: null, last_digest_on: '2026-12-07', done_tabs: ['orient'], overflow: true, failures: '2' }] : []));
    expect(await progressStore(q).cursor(PID)).toEqual({ lastScanAt: '2026-12-08T15:00:00.000Z', lastActivityAt: null,
      lastDigestOn: '2026-12-07', doneTabs: ['orient'], overflow: true, failures: 2 });
  });
  it('saveCursor upserts by contract and sends the tab list as one string', async () => {
    const { q, calls } = fakeQ(() => []);
    await progressStore(q).saveCursor(PID, { lastScanAt: '2026-12-08T15:00:00.000Z', lastActivityAt: null, lastDigestOn: null, doneTabs: ['orient', 'draft'], overflow: false, failures: 0 });
    const up = calls.find((c) => c.sql.includes('INSERT INTO gov_progress_cursor'))!;
    expect(up.sql).toContain('ON CONFLICT (delivery_project_id) DO UPDATE');
    expect(up.rep).toMatchObject({ projectId: PID, doneTabs: 'orient,draft', overflow: false, failures: 0 });
  });
});

describe('activity(): titles and first names only', () => {
  const rows = (sql: string): unknown[] => {
    if (sql.includes('FROM gov_work_tabs')) return [{ id: 't1', at: '2026-12-08T16:00:00Z', who: 'ama@x.com', tab: 'draft' }];
    if (sql.includes('FROM gov_proposal_document_versions')) return [{ id: 'v1', at: '2026-12-08T15:00:00Z', who: 'id-kofi', title: 'Technical approach', version: 3 }];
    if (sql.includes('FROM gov_proposal_document_gaps')) return [{ id: 'g1', at: '2026-12-08T17:00:00Z', who: null }];
    if (sql.includes('FROM gov_source_bundles')) return [{ id: 'b1', at: '2026-12-08T14:00:00Z' }];
    if (sql.includes('FROM platform_identities')) return [{ id: 'id-kofi', email: 'kofi@x.com', name: 'Kofi Mensah' }, { id: 'id-ama', email: 'ama@x.com', name: 'Ama Owusu' }];
    return [];
  };
  it('one event per source row, oldest first, with first names and the tab number and label', async () => {
    const { q } = fakeQ(rows);
    expect(await progressStore(q).activity(PID, '2026-12-08T00:00:00.000Z')).toEqual([
      { kind: 'bundle', id: 'b1', at: '2026-12-08T14:00:00.000Z', who: null },
      { kind: 'doc_version', id: 'v1', at: '2026-12-08T15:00:00.000Z', who: 'Kofi', docTitle: 'Technical approach', version: 3 },
      { kind: 'tab_started', id: 't1', at: '2026-12-08T16:00:00.000Z', who: 'Ama', tabNumber: 2, tabLabel: 'Draft' },
      { kind: 'gap_resolved', id: 'g1', at: '2026-12-08T17:00:00.000Z', who: null },
    ]);
  });
  it('never reads document content, gap text or file names; system-authored versions are skipped; every read is bounded', async () => {
    const { q, calls } = fakeQ(rows);
    await progressStore(q).activity(PID, '2026-12-08T00:00:00.000Z');
    for (const c of calls) {
      expect(c.sql.replace(/::text\b/g, '')).not.toMatch(/\b(content|body|text|question|answer|file_name|filename|path)\b/i);
      expect(c.sql).toMatch(/LIMIT \d+/);
    }
    expect(calls.find((c) => c.sql.includes('gov_proposal_document_versions'))!.sql).toContain("author_kind <> 'system'");
  });
  it('no names to look up → no identity query', async () => {
    const { q, calls } = fakeQ((sql) => (sql.includes('FROM gov_source_bundles') ? [{ id: 'b1', at: '2026-12-08T14:00:00Z' }] : []));
    await progressStore(q).activity(PID, '2026-12-08T00:00:00.000Z');
    expect(calls.some((c) => c.sql.includes('platform_identities'))).toBe(false);
  });
});

describe('recentPosts and progressRow', () => {
  it('recentPosts counts only posted prog: keys on the ticket', async () => {
    const { q, calls } = fakeQ(() => [{ n: '3' }]);
    expect(await progressStore(q).recentPosts('9', '2026-12-08T15:00:00.000Z')).toBe(3);
    expect(calls[0].sql).toContain("event_key LIKE 'prog:%'");
    expect(calls[0].sql).toContain('posted_at >');
  });
  it('progressRow: last activity as ISO and the failure streak; no cursor row → 0 failures', async () => {
    const { q } = fakeQ((sql) => (sql.startsWith('SELECT GREATEST') ? [{ last: '2026-12-04T20:00:00Z', failures: null }] : []));
    expect(await progressStore(q).progressRow(PID)).toEqual({ lastActivityAt: '2026-12-04T20:00:00.000Z', failures: 0 });
  });
  it('progressRow: no activity at all → null', async () => {
    const { q } = fakeQ((sql) => (sql.startsWith('SELECT GREATEST') ? [{ last: null, failures: 3 }] : []));
    expect(await progressStore(q).progressRow(PID)).toEqual({ lastActivityAt: null, failures: 3 });
  });
});

describe('the GOV_PROGRESS_POSTS backstop', () => {
  it('on unless set to off (any case)', () => {
    expect(defaultProgressDeps({}).enabled()).toBe(true);
    expect(defaultProgressDeps({ GOV_PROGRESS_POSTS: 'on' }).enabled()).toBe(true);
    expect(defaultProgressDeps({ GOV_PROGRESS_POSTS: 'off' }).enabled()).toBe(false);
    expect(defaultProgressDeps({ GOV_PROGRESS_POSTS: ' OFF ' }).enabled()).toBe(false);
  });
});
