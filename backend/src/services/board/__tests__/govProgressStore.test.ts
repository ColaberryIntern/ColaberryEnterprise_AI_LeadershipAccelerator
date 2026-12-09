jest.mock('../govRetired', () => ({
  sqlRetiredIds: jest.fn(),
  withoutRetired: jest.fn(async <T,>(items: readonly T[], idOf: (i: T) => string, read: (ids: string[]) => Promise<string[]>) => {
    const gone = new Set(await read(items.map(idOf)));
    return items.filter((i) => !gone.has(idOf(i)));
  }),
}));

import { progressStore, defaultProgressDeps, progressIdentity, resetProgressSchema, CURSOR_DDL, CURSOR_UNSURE_DDL } from '../govProgressStore';
import { sqlRetiredIds } from '../govRetired';
import { WORK_TABS_DDL } from '../govWorkTabsDdl';
import { readFileSync } from 'fs';
import { join } from 'path';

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
  it('the lazy gov_work_tabs table is ensured (with the work-tab store\'s own DDL) before any read that names it', async () => {
    for (const read of [(s: ReturnType<typeof progressStore>) => s.progressRows([PID]), (s: ReturnType<typeof progressStore>) => s.progressRow(PID),
      (s: ReturnType<typeof progressStore>) => s.activity(PID, '2026-12-08T15:00:00.000Z')]) {
      resetProgressSchema();
      const { q, calls } = fakeQ(() => []);
      await read(progressStore(q));
      const firstRead = calls.findIndex((c) => /FROM gov_work_tabs/.test(c.sql) || /\bgov_work_tabs w\b/.test(c.sql));
      expect(firstRead).toBeGreaterThan(-1);
      for (const ddl of WORK_TABS_DDL) {
        const at = calls.findIndex((c) => c.sql === ddl);
        expect(at).toBeGreaterThan(-1);
        expect(at).toBeLessThan(firstRead);
      }
    }
  });
  it('the work-tab store creates its table from the same statements (one DDL, never two that drift)', () => {
    const src = readFileSync(join(__dirname, '..', 'govWorkTabStore.ts'), 'utf8');
    expect(src).toContain('for (const sql of WORK_TABS_DDL) await sequelize.query(sql);');
    expect(src).not.toMatch(/CREATE TABLE IF NOT EXISTS gov_work_tabs/);
    expect(WORK_TABS_DDL[0]).toMatch(/^CREATE TABLE IF NOT EXISTS gov_work_tabs \(/);
  });
  it('maps a row to ISO times, a tab list and a failure count', async () => {
    const { q } = fakeQ((sql) => (sql.startsWith('SELECT last_scan_at')
      ? [{ last_scan_at: '2026-12-08 15:00:00+00', last_activity_at: null, last_digest_on: '2026-12-07', done_tabs: ['orient'], overflow: true, failures: '2', unsure: ['prog:x:1'] }] : []));
    expect(await progressStore(q).cursor(PID)).toEqual({ lastScanAt: '2026-12-08T15:00:00.000Z', lastActivityAt: null,
      lastDigestOn: '2026-12-07', doneTabs: ['orient'], overflow: true, failures: 2, unsure: ['prog:x:1'] });
  });
  it('saveCursor upserts by contract and sends the tab list as one string', async () => {
    const { q, calls } = fakeQ(() => []);
    await progressStore(q).saveCursor(PID, { lastScanAt: '2026-12-08T15:00:00.000Z', lastActivityAt: null, lastDigestOn: null, doneTabs: ['orient', 'draft'], overflow: false, failures: 0 });
    const up = calls.find((c) => c.sql.includes('INSERT INTO gov_progress_cursor'))!;
    expect(up.sql).toContain('ON CONFLICT (delivery_project_id) DO UPDATE');
    expect(up.rep).toMatchObject({ projectId: PID, doneTabs: 'orient,draft', overflow: false, failures: 0, unsure: '' });
  });
  it('GP4 attempt 4: the unsure keys are saved and kept on update; the column is added to a table made before it', async () => {
    const { q, calls } = fakeQ(() => []);
    await progressStore(q).saveCursor(PID, { lastScanAt: '2026-12-08T15:00:00.000Z', lastActivityAt: null, lastDigestOn: null, doneTabs: [], overflow: false, failures: 1, unsure: ['prog:tab_started:w1', 'digest:2026-12-08'] });
    const up = calls.find((c) => c.sql.includes('INSERT INTO gov_progress_cursor'))!;
    expect(up.rep).toMatchObject({ unsure: 'prog:tab_started:w1,digest:2026-12-08' });
    expect(up.sql).toContain("string_to_array(:unsure, ',')");
    expect(up.sql).toContain('unsure = EXCLUDED.unsure');
    expect(calls.findIndex((c) => c.sql === CURSOR_UNSURE_DDL)).toBe(1); // right after the CREATE, before any read
    expect(CURSOR_UNSURE_DDL).toMatch(/^ALTER TABLE gov_progress_cursor ADD COLUMN IF NOT EXISTS unsure text\[\] NOT NULL DEFAULT '\{\}'$/);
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
    const reads = calls.filter((c) => !/^\s*(CREATE|ALTER) /.test(c.sql)); // the lazy tables' DDL is not a read
    expect(reads.length).toBeGreaterThanOrEqual(4);
    for (const c of reads) {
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

describe('GP4 attempt 2: progressIdentity (the unattended poster posts only on a confirmed token)', () => {
  const ops = (first: unknown, after: unknown = first, refresh: () => Promise<string> = async () => 'tok') => {
    let n = 0;
    return { lastBcIdentityCheck: jest.fn(() => (n++ === 0 ? first : after) as never), refreshBcToken: jest.fn(refresh) };
  };
  it('a verdict on record is used as it is, with no new check', async () => {
    const m = ops({ outcome: 'match' }); expect(await progressIdentity(m)).toBe('match'); expect(m.refreshBcToken).not.toHaveBeenCalled();
    const x = ops({ outcome: 'mismatch' }); expect(await progressIdentity(x)).toBe('mismatch'); expect(x.refreshBcToken).not.toHaveBeenCalled();
  });
  it('none on record, or unknown: the check runs first, then is read again', async () => {
    const a = ops(null, { outcome: 'match' }); expect(await progressIdentity(a)).toBe('match'); expect(a.refreshBcToken).toHaveBeenCalledTimes(1);
    const b = ops({ outcome: 'unknown' }, { outcome: 'mismatch' }); expect(await progressIdentity(b)).toBe('mismatch');
    const c = ops(null, null); expect(await progressIdentity(c)).toBe('unknown');
  });
  it('a check that throws stays unknown', async () => {
    const t = ops(null, { outcome: 'match' }, async () => { throw new Error('CCPP down'); });
    expect(await progressIdentity(t)).toBe('unknown');
  });
});

describe('GP4 attempt 2: progressRows (the queue cards, one read)', () => {
  it('no ids → no query at all', async () => {
    const { q, calls } = fakeQ(() => []);
    expect(await progressStore(q).progressRows([])).toEqual([]);
    expect(calls).toHaveLength(0);
  });
  it('ONE bounded, parameterized read for every id (after the lazy table); working = not submitted and outcome pending', async () => {
    const B = '22222222-2222-4222-8222-222222222222';
    const { q, calls } = fakeQ((sql) => (sql.includes('FROM delivery_projects p') ? [
      { pid: PID, last: '2026-12-04T20:00:00Z', failures: 3, submitted: null, outcome: 'pending' },
      { pid: B, last: null, failures: null, submitted: '2026-12-01T00:00:00Z', outcome: null },
    ] : []));
    expect(await progressStore(q).progressRows([PID, B])).toEqual([
      { projectId: PID, lastActivityAt: '2026-12-04T20:00:00.000Z', failures: 3, working: true },
      { projectId: B, lastActivityAt: null, failures: 0, working: false },
    ]);
    const read = calls.filter((c) => c.sql.includes('FROM delivery_projects p'));
    expect(read).toHaveLength(1);
    expect(read[0].rep).toEqual({ ids: [PID, B] });
    expect(read[0].sql).toMatch(/LIMIT \d+/);
    expect(read[0].sql).toContain("v.author_kind <> 'system'");
    expect(calls[0].sql).toBe(CURSOR_DDL);
  });
  it('a decided outcome is not working', async () => {
    const { q } = fakeQ((sql) => (sql.includes('FROM delivery_projects p') ? [{ pid: PID, last: null, failures: 0, submitted: null, outcome: 'won' }] : []));
    expect((await progressStore(q).progressRows([PID]))[0].working).toBe(false);
  });
});
