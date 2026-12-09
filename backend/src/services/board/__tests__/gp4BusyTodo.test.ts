/**
 * GP4 attempt 4 (diagnostic retry, CC-20261205-sch1): a BUSY to-do never blocks a post. Attempt 3 made the marker lookup a
 * precondition of every post and threw past the client's 20-page cap; on a to-do with 300+ comments Ask, the runner and
 * the progress poster then never posted. Here every comment list has MORE than 20 full pages (15 comments each, a "next"
 * link on every page), on EVERY call, through the REAL httpGovBcClient. Our own posts show on page 1, so a post that
 * landed can be found; a post past the cap cannot.
 */
jest.mock('../../ops/basecampToken', () => ({
  getBcToken: () => 'tok-secret',
  lastBcIdentityCheck: jest.fn(() => null),
  refreshBcToken: jest.fn(async () => 'tok2'),
}));
jest.mock('../ticketStore', () => ({ ...jest.requireActual('../ticketStore'), postedKeys: jest.fn(async () => new Set(['ask:c1:may-have-landed'])) }));
import { httpGovBcClient } from '../../factory/govBasecampClient';
import { postAsk, landedFlag, defaultAskDeps, type AskDeps } from '../govAsk';
import { postedKeys } from '../ticketStore';
import { runGovEvent, type GovBasecampDeps } from '../../factory/govBasecampRunner';
import type { ClaimResult, GovBcEventStore } from '../../factory/govBasecampStore';
import { runGovProgress, progressMarker, type Activity, type Cursor, type ProgressDeps } from '../govProgressPoster';

type Mode = 'timeout-landed' | 'timeout-lost';
function busyBasecamp() {
  const landed: string[] = []; // the comments WE posted: shown on page 1
  const modes: Mode[] = [];
  const s = { commentGets: 0, posts: 0 };
  const fetchFn = jest.fn(async (u: string, init: RequestInit) => {
    if (init.method === 'POST') {
      s.posts++;
      const content = String(JSON.parse(String(init.body)).content);
      const mode = modes.shift();
      if (mode !== 'timeout-lost') landed.push(content);
      if (mode) throw Object.assign(new Error('timed out'), { name: 'TimeoutError' });
      return new Response(JSON.stringify({ id: 9000 + landed.length }), { status: 201 });
    }
    if (String(u).includes('comments.json')) s.commentGets++;
    const n = Number(/[?&]page=(\d+)/.exec(String(u))?.[1] ?? 1);
    const filler = Array.from({ length: 15 }, (_, i) => ({ id: n * 100 + i, content: 'an older note' }));
    const items = n === 1 ? [...landed.map((content, i) => ({ id: 5000 + i, content })), ...filler] : filler;
    const next = String(u).replace(/[?&]page=\d+/, '') + (String(u).includes('?') ? '&' : '?') + `page=${n + 1}`;
    return new Response(JSON.stringify(items), { status: 200, headers: { Link: `<${next}>; rel="next"` } });
  });
  const client = (bucket: string) => httpGovBcClient(bucket, fetchFn as unknown as typeof fetch);
  return { fetchFn, client, landed, modes, s };
}

// ---------- GP3 Ask ----------
const P = '22222222-2222-4222-8222-222222222222';
const CID = '33333333-3333-4333-8333-333333333333';
function askDeps(bc: ReturnType<typeof busyBasecamp>) {
  const claimed = new Set<string>();
  const deps: AskDeps = {
    members: async () => [{ email: 'owner@colaberry.com', role: 'delivery_owner' }],
    ticket: async () => ({ id: 't1', bucket: '99', todoId: '777' }),
    client: (b) => bc.client(b),
    claim: async (t, k) => { if (claimed.has(t + k)) return false; claimed.add(t + k); return true; },
    release: async (t, k) => { claimed.delete(t + k); },
    flagged: async (t, k) => claimed.has(t + k),
    log: () => undefined,
  };
  return { deps, claimed };
}
const ALI = { email: 'ali@colaberry.com', name: 'Ali', isApprover: true, isGovLead: false };

describe('Ask on a to-do with more than 20 pages of comments', () => {
  it('the production flag check reads the ticket\'s event keys (board_ticket_events)', async () => {
    const d = defaultAskDeps();
    expect(await d.flagged('t9', landedFlag('ask:c1'))).toBe(true);
    expect(await d.flagged('t9', landedFlag('ask:c2'))).toBe(false);
    expect(postedKeys).toHaveBeenCalledWith('t9');
  });
  it('a fresh clientId posts exactly once, with no lookup at all', async () => {
    const bc = busyBasecamp(); const { deps } = askDeps(bc);
    expect(await postAsk(P, ALI, { question: 'Which forms?', clientId: CID }, deps)).toMatchObject({ posted: true });
    expect(bc.s.posts).toBe(1); expect(bc.landed).toHaveLength(1); expect(bc.s.commentGets).toBe(0);
  });
  it('a press that timed out and LANDED (marker on page 1) is never posted twice', async () => {
    const bc = busyBasecamp(); const { deps, claimed } = askDeps(bc);
    bc.modes.push('timeout-landed');
    await expect(postAsk(P, ALI, { question: 'q', clientId: CID }, deps)).rejects.toMatchObject({ errorClass: 'TimeoutError' });
    expect(claimed.has('t1' + landedFlag(`ask:${CID}`))).toBe(true);
    expect(await postAsk(P, ALI, { question: 'q', clientId: CID }, deps)).toEqual({ posted: false, reason: 'already_asked' });
    expect(bc.landed).toHaveLength(1); expect(bc.s.posts).toBe(1);
  });
  it('a press that timed out and did NOT land is posted by the next press (the capped lookup says "not found")', async () => {
    const bc = busyBasecamp(); const { deps } = askDeps(bc);
    bc.modes.push('timeout-lost');
    await expect(postAsk(P, ALI, { question: 'q', clientId: CID }, deps)).rejects.toMatchObject({ errorClass: 'TimeoutError' });
    expect(await postAsk(P, ALI, { question: 'q', clientId: CID }, deps)).toMatchObject({ posted: true });
    expect(bc.landed).toHaveLength(1);
  });
});

// ---------- the factory runner ----------
function memStore(): GovBcEventStore & { rows: Map<string, { status: string; stale?: boolean }> } {
  const rows = new Map<string, { status: string; stale?: boolean }>();
  return {
    rows,
    async claim(p, key): Promise<ClaimResult> {
      const r = rows.get(`${p}|${key}`);
      if (!r) { rows.set(`${p}|${key}`, { status: 'pending' }); return 'claimed'; }
      if (r.status === 'pending' && r.stale) { r.stale = false; return 'reclaimed'; }
      return r.status === 'done' ? 'done' : 'busy';
    },
    async markDone(p, key) { rows.set(`${p}|${key}`, { status: 'done' }); },
    async release(p, key) { if (rows.get(`${p}|${key}`)?.status === 'pending') rows.delete(`${p}|${key}`); },
    async bcId() { return null; },
  };
}
function runnerDeps(bc: ReturnType<typeof busyBasecamp>, store = memStore()) {
  const deps: GovBasecampDeps = {
    ticket: async () => ({ todoId: '777', listId: 'L1', bucket: '99' }), client: (b) => bc.client(b), store,
    renderBriefPdf: async () => Buffer.from('%PDF-1.7'), renderResultSummaryPdf: async () => Buffer.from('%PDF-1.7'),
    readFile: async () => Buffer.from('%PDF-1.7'), sleep: async () => undefined, now: () => new Date('2026-12-08T15:40:00Z'),
    leadEmail: () => 'sharath@colaberry.com',
  };
  return { deps, store };
}
const approval = () => ({ type: 'approval_recorded', projectId: P, contractTitle: 'Texas DIR AI Pilot', what: 'gold_gate', approvalId: 'appr-1',
  approverName: 'Ali Muwwakkil', approverEmail: 'ali@colaberry.com', at: '2026-12-08T15:40:00Z' });

describe('the runner on a to-do with more than 20 pages of comments', () => {
  it('a fresh claim posts the comment exactly once, with no lookup', async () => {
    const bc = busyBasecamp(); const { deps } = runnerDeps(bc);
    expect((await runGovEvent(approval(), deps)).outcome).toBe('posted');
    expect(bc.landed).toHaveLength(1); expect(bc.s.commentGets).toBe(0);
    expect((await runGovEvent(approval(), deps)).outcome).toBe('already'); // the ledger, not Basecamp, says so
    expect(bc.landed).toHaveLength(1);
  });
  it('a post that timed out and landed: the retry looks first (page 1) and adopts it, posted once', async () => {
    const bc = busyBasecamp(); const { deps } = runnerDeps(bc);
    bc.modes.push('timeout-landed');
    expect((await runGovEvent(approval(), deps)).outcome).toBe('already');
    expect(bc.landed).toHaveLength(1); expect(bc.s.posts).toBe(1);
  });
  it('every attempt timed out: the row stays pending; the stale takeover looks first and never posts twice', async () => {
    const bc = busyBasecamp(); const { deps, store } = runnerDeps(bc);
    bc.modes.push('timeout-landed', 'timeout-lost', 'timeout-lost');
    // attempt 1 lands (but times out); attempt 2 looks first and finds it
    expect((await runGovEvent(approval(), deps)).outcome).toBe('already');
    expect(bc.landed).toHaveLength(1);
    const bc2 = busyBasecamp(); const r2 = runnerDeps(bc2);
    bc2.modes.push('timeout-lost', 'timeout-lost', 'timeout-lost');
    expect((await runGovEvent(approval(), r2.deps)).outcome).toBe('failed');
    expect([...r2.store.rows.values()][0]).toMatchObject({ status: 'pending' }); // kept, not released
    expect((await runGovEvent(approval(), r2.deps)).outcome).toBe('in_flight'); // still fresh: nobody posts
    [...r2.store.rows.values()][0].stale = true;
    expect((await runGovEvent(approval(), r2.deps)).outcome).toBe('posted'); // taken over: looked (not there), posted once
    expect(bc2.landed).toHaveLength(1);
    void store;
  });
  it('a holder that died right after its post landed: the stale takeover finds the marker on page 1 and posts nothing', async () => {
    const bc = busyBasecamp(); const { deps, store } = runnerDeps(bc);
    expect((await runGovEvent(approval(), deps)).outcome).toBe('posted');
    const marker = /ref ([^<]+)<\/em>/.exec(bc.landed[0])?.[1] ?? 'gov-evt';
    expect(bc.landed[0]).toContain(marker);
    const [k] = [...store.rows.keys()];
    store.rows.set(k, { status: 'pending', stale: true }); // as if the holder posted, then died before markDone
    expect((await runGovEvent(approval(), deps)).outcome).toBe('already');
    expect(bc.landed).toHaveLength(1); expect(bc.s.posts).toBe(1);
  });
});

// ---------- the progress poster ----------
const at = (min: number) => new Date(Date.UTC(2026, 11, 8, 15, min)).toISOString();
function posterWorld(bc: ReturnType<typeof busyBasecamp>, cursor: Cursor) {
  const state = { cursor, keys: new Set<string>(), acts: [{ kind: 'tab_started', id: 'w1', at: at(5), who: 'Ama', tabNumber: 2, tabLabel: 'Draft' }] as Activity[] };
  const gov = bc.client('99');
  const ticket = { id: 't1', bucket: '99', todoId: '777' };
  const deps: ProgressDeps = {
    enabled: () => true,
    contracts: async () => [{ projectId: P, title: 'Herriman', ticket }],
    cursor: async () => ({ ...state.cursor, doneTabs: [...state.cursor.doneTabs], unsure: [...(state.cursor.unsure ?? [])] }),
    saveCursor: async (_p, c) => { state.cursor = { ...c }; },
    activity: async (_p, since) => state.acts.filter((a) => a.at >= since),
    doneTabs: async () => [],
    handledKeys: async () => new Set(state.keys),
    recentPosts: async () => 0,
    claim: async (_t, k) => { if (state.keys.has(k)) return false; state.keys.add(k); return true; },
    release: async (_t, k) => { state.keys.delete(k); },
    post: async (t, html) => gov.postComment(t.todoId, html),
    findMarker: async (t, marker) => !!(await gov.findCommentWithMarker(t.todoId, marker)),
    identity: async () => 'match',
    now: () => new Date(Date.UTC(2026, 11, 8, 16, 0)), // 10:00 CST: no digest
    log: () => undefined,
  };
  return { deps, state };
}
const cur = (o: Partial<Cursor> = {}): Cursor => ({ lastScanAt: at(0), lastActivityAt: null, lastDigestOn: null, doneTabs: [], overflow: false, failures: 0, ...o });

describe('the progress poster on a to-do with more than 20 pages of comments', () => {
  it('failures=1 (an earlier run failed): the next run posts within ONE run and failures goes back to 0, with no lookup', async () => {
    const bc = busyBasecamp(); const w = posterWorld(bc, cur({ failures: 1 }));
    const s = await runGovProgress(w.deps);
    expect(s).toMatchObject({ posted: 1, failed: 0 });
    expect(w.state.cursor.failures).toBe(0);
    expect(bc.landed).toHaveLength(1); expect(bc.s.commentGets).toBe(0);
  });
  it('a key that timed out and LANDED (marker on page 1) is never posted twice', async () => {
    const bc = busyBasecamp(); const w = posterWorld(bc, cur());
    bc.modes.push('timeout-landed');
    expect(await runGovProgress(w.deps)).toMatchObject({ posted: 1, failed: 0 }); // the timeout lookup found it
    w.state.acts.push({ kind: 'doc_version', id: 'v1', at: at(6), who: 'Kofi', docTitle: 'Technical Approach', version: 3 });
    await runGovProgress(w.deps);
    expect(bc.landed.filter((h) => h.includes(progressMarker('prog:tab_started:w1')))).toHaveLength(1);
  });
  it('a key that timed out and was not seen is remembered as unsure; the next run looks for THAT key only, then posts it once', async () => {
    const bc = busyBasecamp(); const w = posterWorld(bc, cur());
    bc.modes.push('timeout-lost');
    expect(await runGovProgress(w.deps)).toMatchObject({ posted: 0, failed: 1 });
    expect(w.state.cursor.unsure).toEqual(['prog:tab_started:w1']);
    const before = bc.s.commentGets;
    expect(await runGovProgress(w.deps)).toMatchObject({ posted: 1, failed: 0 });
    expect(bc.s.commentGets).toBeGreaterThan(before); // it looked (capped: not found) before posting
    expect(w.state.cursor).toMatchObject({ failures: 0, unsure: [] });
    expect(bc.landed).toHaveLength(1);
  });
  it('an unsure key whose marker is on page 1 is adopted, not posted again', async () => {
    const bc = busyBasecamp(); const w = posterWorld(bc, cur({ unsure: ['prog:tab_started:w1'] }));
    bc.landed.push(`earlier<br><em>ref ${progressMarker('prog:tab_started:w1')}</em>`);
    expect(await runGovProgress(w.deps)).toMatchObject({ posted: 1, failed: 0 });
    expect(bc.s.posts).toBe(0); expect(w.state.cursor.unsure).toEqual([]);
  });
});
