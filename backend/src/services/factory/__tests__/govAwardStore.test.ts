/**
 * GV3.4 govAwardStore over a scripted fake database: the lazy tables (once), one result per project (ON CONFLICT DO NOTHING,
 * read back), and approve() as ONE transaction: row lock, won required, approval + move to building together, a second
 * approval returns the first, a post-build status is refused with nothing written.
 */
import { CREATE_SQL, resetGovAwardSchema, sqlGovAwardStore, type AwardDb } from '../govAwardStore';

const P = '11111111-2222-4333-8444-555555555555';

function fakeDb(initial: { status?: string; result?: string | null } = {}) {
  const state = { status: initial.status ?? 'discovery', result: initial.result ?? null as string | null, approval: null as any, txs: 0, txOpen: false };
  const calls: { sql: string; r: Record<string, unknown>; tx: boolean }[] = [];
  const db: AwardDb = {
    async query<T>(sql: string, r: Record<string, unknown>, tx?: unknown): Promise<T[]> {
      calls.push({ sql: sql.replace(/\s+/g, ' ').trim(), r, tx: Boolean(tx) });
      const s = sql.replace(/\s+/g, ' ');
      if (/^CREATE TABLE/.test(s.trim())) return [];
      if (/FROM delivery_projects/.test(s)) return (r.p === P ? [{ id: P, name: 'Herriman ERP', status: state.status }] : []) as T[];
      if (/^ ?INSERT INTO gov_results/.test(s)) {
        if (state.result) return [];
        state.result = String(r.result);
        return [{ id: 'r1', project_id: P, result: r.result, reason: r.reason, recorded_by: r.by, recorded_at: '2026-12-08T15:40:00Z' }] as T[];
      }
      if (/FROM gov_results/.test(s)) return (state.result ? [{ id: 'r1', project_id: P, result: state.result, reason: null, recorded_by: 'ali@colaberry.com', recorded_at: '2026-12-08T15:40:00Z' }] : []) as T[];
      if (/^ ?INSERT INTO gov_award_approvals/.test(s)) {
        if (state.approval) return [];
        state.approval = { id: 'a1', project_id: P, approved_by: r.by, approved_at: '2026-12-09T16:00:00Z', status_from: r.from, list_id: null, list_url: null };
        return [state.approval] as T[];
      }
      if (/FROM gov_award_approvals/.test(s)) return (state.approval ? [state.approval] : []) as T[];
      if (/^ ?UPDATE delivery_projects/.test(s)) { if (state.status === r.from) state.status = 'building'; return []; }
      if (/^ ?UPDATE gov_award_approvals/.test(s)) { Object.assign(state.approval, { list_id: r.listId, list_url: r.listUrl }); return []; }
      throw new Error('unexpected SQL ' + s);
    },
    async transaction<T>(fn: (tx: unknown) => Promise<T>): Promise<T> {
      state.txs++; state.txOpen = true;
      const snapshot = { status: state.status, approval: state.approval };
      try { return await fn('TX'); } catch (e) { state.status = snapshot.status; state.approval = snapshot.approval; throw e; } finally { state.txOpen = false; }
    },
  };
  return { db, state, calls };
}

beforeEach(() => resetGovAwardSchema());

it('makes both tables lazily, once, each with its one-per-project unique constraint', async () => {
  const f = fakeDb();
  const s = sqlGovAwardStore(f.db);
  await s.result(P); await s.approval(P); await s.project(P);
  expect(f.calls.filter((c) => /^CREATE TABLE/.test(c.sql))).toHaveLength(2);
  expect(CREATE_SQL[0]).toMatch(/gov_results_one_per_project UNIQUE \(project_id\)/);
  expect(CREATE_SQL[1]).toMatch(/gov_award_approvals_one_per_project UNIQUE \(project_id\)/);
});

it('a table failing to create is retried on the next call (not memoized as ready)', async () => {
  const f = fakeDb();
  let first = true;
  const flaky: AwardDb = { ...f.db, query: async (sql, r, tx) => { if (first && /^CREATE/.test(sql.trim())) { first = false; throw new Error('db down'); } return f.db.query(sql, r, tx); } };
  const s = sqlGovAwardStore(flaky);
  await expect(s.result(P)).rejects.toThrow('db down');
  await expect(s.result(P)).resolves.toBeNull();
});

it('insertResult: the first inserts (created), a second reads back the same record (created: false)', async () => {
  const f = fakeDb();
  const s = sqlGovAwardStore(f.db);
  const a = await s.insertResult({ projectId: P, result: 'won', reason: null, by: 'Omolola@Gmail.com' });
  const b = await s.insertResult({ projectId: P, result: 'won', reason: null, by: 'ali@colaberry.com' });
  expect(a.created).toBe(true); expect(a.record.recordedBy).toBe('omolola@gmail.com');
  expect(b.created).toBe(false); expect(b.record.id).toBe(a.record.id);
  expect(f.calls.find((c) => /INSERT INTO gov_results/.test(c.sql))!.sql).toMatch(/ON CONFLICT \(project_id\) DO NOTHING/);
});

it('approve: in ONE transaction, locks the project row, records the approval and moves it to building', async () => {
  const f = fakeDb({ result: 'won' });
  const s = sqlGovAwardStore(f.db);
  const out = await s.approve(P, 'ali@colaberry.com');
  expect(out).toMatchObject({ kind: 'approved', created: true, statusTo: 'building', approval: { statusFrom: 'discovery' } });
  expect(f.state.status).toBe('building'); expect(f.state.txs).toBe(1);
  const inTx = f.calls.filter((c) => c.tx).map((c) => c.sql);
  expect(inTx[0]).toMatch(/FROM delivery_projects .*FOR UPDATE$/);
  expect(inTx.some((q) => /INSERT INTO gov_award_approvals/.test(q))).toBe(true);
  expect(inTx.some((q) => /UPDATE delivery_projects SET status = 'building'/.test(q))).toBe(true);
});

it('approve twice: the same approval, created: false, the project moved once', async () => {
  const f = fakeDb({ result: 'won' });
  const s = sqlGovAwardStore(f.db);
  const a = await s.approve(P, 'ali@colaberry.com');
  const b = await s.approve(P, 'ali@colaberry.com');
  expect(b).toMatchObject({ kind: 'approved', created: false });
  expect((b as any).approval.id).toBe((a as any).approval.id);
  expect(f.calls.filter((c) => /UPDATE delivery_projects/.test(c.sql))).toHaveLength(1);
});

it('approve without won: not_won, nothing written; unknown project: not_found', async () => {
  const f = fakeDb({ result: 'lost' });
  const s = sqlGovAwardStore(f.db);
  expect(await s.approve(P, 'ali@colaberry.com')).toEqual({ kind: 'not_won', result: 'lost' });
  expect(await sqlGovAwardStore(fakeDb().db).approve(P, 'a')).toEqual({ kind: 'not_won', result: null });
  expect(await s.approve('99999999-2222-4333-8444-555555555555', 'a')).toEqual({ kind: 'not_found' });
  expect(f.calls.some((c) => /INSERT INTO gov_award_approvals|UPDATE delivery_projects/.test(c.sql))).toBe(false);
});

it('approve a project in review: refused, no approval, no move', async () => {
  const f = fakeDb({ result: 'won', status: 'review' });
  const s = sqlGovAwardStore(f.db);
  expect(await s.approve(P, 'ali@colaberry.com')).toEqual({ kind: 'refused', status: 'review' });
  expect(f.state.approval).toBeNull(); expect(f.state.status).toBe('review');
});

it('approve a project already building: approved, no status update', async () => {
  const f = fakeDb({ result: 'won', status: 'building' });
  const s = sqlGovAwardStore(f.db);
  expect(await s.approve(P, 'ali@colaberry.com')).toMatchObject({ kind: 'approved', created: true });
  expect(f.calls.some((c) => /UPDATE delivery_projects/.test(c.sql))).toBe(false);
});

it('a failure inside the transaction rolls back the approval and the move together', async () => {
  const f = fakeDb({ result: 'won' });
  const broken: AwardDb = { ...f.db, query: async (sql, r, tx) => { if (/UPDATE delivery_projects/.test(sql)) throw new Error('deadlock'); return f.db.query(sql, r, tx); } };
  const s = sqlGovAwardStore(broken);
  await expect(s.approve(P, 'ali@colaberry.com')).rejects.toThrow('deadlock');
  expect(f.state.approval).toBeNull(); expect(f.state.status).toBe('discovery');
});

it('setList stores the delivery list on the approval', async () => {
  const f = fakeDb({ result: 'won' });
  const s = sqlGovAwardStore(f.db);
  await s.approve(P, 'ali@colaberry.com');
  await s.setList(P, '9000', 'https://3.basecamp.com/3945211/buckets/1/todolists/9000');
  expect(await s.approval(P)).toMatchObject({ listId: '9000', listUrl: 'https://3.basecamp.com/3945211/buckets/1/todolists/9000' });
});
