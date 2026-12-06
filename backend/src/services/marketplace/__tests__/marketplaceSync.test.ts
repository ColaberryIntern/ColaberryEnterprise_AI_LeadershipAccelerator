import { effectsFor, syncOpportunityWith, syncState, OUT_OF_SYNC_AT, type MarketSyncDeps, type Transition } from '../marketplaceSync';
import { stepMarker } from '../marketplaceTicket';
import type { StoredTicket } from '../../board/ticketStore';

/** MK3.1 (CC-20261206-ab28): each status change lands its Basecamp effect once; closes only through the gate. */
const OPP = '11111111-1111-4111-8111-111111111111';
const NOW = new Date('2026-12-07T16:00:00.000Z');
const L = { platform: 'Upwork', jobId: '~0FAKE' };
const TICKET: StoredTicket = { id: 'tk1', subjectType: 'marketplace', subjectId: OPP, kind: 'upwork', bucket: '49814305', todoId: '901',
  listId: '900', url: 'https://3.basecamp.com/x', createdBy: 'ali@colaberry.com', createdAt: NOW } as unknown as StoredTicket;

let seq = 0;
const tr = (from: string, to: string, actor = 'ali@colaberry.com', note: string | null = null): Transition =>
  ({ id: `e${++seq}-0000-0000`, from, to, actor, note, at: new Date(NOW.getTime() + seq * 60_000).toISOString() });

/** An in-memory Basecamp list with the four step to-dos, and the event-key store. */
function world(completedSteps: number[] = [1]) {
  const s = {
    transitions: [] as Transition[], keys: new Set<string>(),
    todos: [1, 2, 3, 4].map((n) => ({ id: 1000 + n, description: `<p>${stepMarker(n)}</p>`, completed: completedSteps.includes(n) })),
    notes: [] as Array<{ todoId: string; html: string; pdfs: string[] }>, closes: [] as string[],
    failNotes: 0, refuseClose: false, failTodos: false,
  };
  const deps: MarketSyncDeps = {
    transitions: async () => [...s.transitions],
    posted: async () => new Set(s.keys),
    claim: async (_t, k) => { if (s.keys.has(k)) return false; s.keys.add(k); return true; },
    release: async (_t, k) => { s.keys.delete(k); },
    todos: async () => { if (s.failTodos) throw Object.assign(new Error('Basecamp 500'), { name: 'BcHttpError' }); return s.todos.map((t) => ({ ...t })); },
    note: async (todoId, html, pdfs) => {
      if (s.failNotes > 0) { s.failNotes--; throw Object.assign(new Error('Basecamp 500'), { name: 'BcHttpError' }); }
      s.notes.push({ todoId, html, pdfs: pdfs.map((p) => p.name) });
    },
    close: async (todoId) => {
      if (s.refuseClose) return { ok: false, rule: 1, reason: 'needs two PDFs' } as never;
      s.closes.push(todoId); const t = s.todos.find((x) => String(x.id) === todoId); if (t) t.completed = true;
      return { ok: true, already: false };
    },
  };
  const run = () => syncOpportunityWith(TICKET, L, deps, NOW);
  return { s, deps, run };
}

beforeEach(() => { seq = 0; jest.spyOn(console, 'warn').mockImplementation(() => undefined); });
afterEach(() => jest.restoreAllMocks());

describe('the spec 7 table, walked opened -> draft_ready -> submitted -> won', () => {
  it('each transition lands exactly its effect, closes through the gate, and replaying writes nothing', async () => {
    const w = world([1, 2]); // Open closed to-do 1, the drafter closed to-do 2
    w.s.transitions.push(tr('scored', 'opened'), tr('opened', 'drafting'), tr('drafting', 'draft_ready', 'system:drafter'));
    expect(await w.run()).toEqual({ pending: 0, failures: 0, outOfSync: false, written: 0 }); // their own flows did these

    w.s.transitions.push(tr('draft_ready', 'submitted'));
    const sub = await w.run();
    expect(sub.written).toBe(2);
    expect(w.s.notes).toHaveLength(1);
    expect(w.s.notes[0].todoId).toBe('1003');
    expect(w.s.notes[0].html).toContain('Submitted by ali@colaberry.com.');
    expect(w.s.closes).toEqual(['1003']);

    w.s.transitions.push(tr('submitted', 'won'));
    await w.run();
    expect(w.s.notes.map((n) => n.todoId)).toEqual(['1003', '1004']);
    expect(w.s.notes[1].html).toContain('Won (recorded by ali@colaberry.com)');
    expect(w.s.closes).toEqual(['1003', '1004']);

    const before = JSON.stringify([w.s.notes, w.s.closes]);
    expect(await w.run()).toEqual({ pending: 0, failures: 0, outOfSync: false, written: 0 });
    expect(JSON.stringify([w.s.notes, w.s.closes])).toBe(before);
  });

  it('every closing note carries two PDFs named for that to-do and transition: none repeats across the list', async () => {
    const w = world([1]);
    w.s.transitions.push(tr('scored', 'opened'), tr('opened', 'lost', 'ali@colaberry.com', 'client hired someone else'));
    await w.run();
    const names = w.s.notes.flatMap((n) => n.pdfs);
    expect(w.s.notes.every((n) => n.pdfs.length === 2)).toBe(true);
    expect(new Set(names).size).toBe(names.length);
  });

  it('interview and delivered are notes only, with no close', async () => {
    const w = world([1, 2, 3]);
    w.s.transitions.push(tr('submitted', 'interview'));
    await w.run();
    expect(w.s.notes).toHaveLength(1); expect(w.s.notes[0].pdfs).toEqual([]); expect(w.s.closes).toEqual([]);
    expect(effectsFor(tr('building', 'delivered'), L).map((e) => [e.step, e.close])).toEqual([[4, false]]);
  });

  it('submitted without the drafter also closes the still-open Draft proposal to-do', async () => {
    const w = world([1]);
    w.s.transitions.push(tr('scored', 'opened'), tr('opened', 'submitted'));
    await w.run();
    expect(w.s.closes.sort()).toEqual(['1002', '1003']);
    expect(w.s.notes.find((n) => n.todoId === '1002')!.html).toContain('submitted without a system draft');
  });
});

describe('boundaries: lost straight after opened, and expired', () => {
  it('lost closes to-do 4 with the reason and every other open to-do with "Closed: lost"', async () => {
    const w = world([1]);
    w.s.transitions.push(tr('scored', 'opened'), tr('opened', 'lost', 'ali@colaberry.com', 'client hired someone else'));
    const r = await w.run();
    expect(r.pending).toBe(0);
    expect(w.s.todos.every((t) => t.completed)).toBe(true);
    expect(w.s.notes.find((n) => n.todoId === '1004')!.html).toContain('Reason: client hired someone else');
    for (const id of ['1002', '1003']) expect(w.s.notes.find((n) => n.todoId === id)!.html).toContain('Closed: lost.');
    expect(w.s.notes.some((n) => n.todoId === '1001')).toBe(false); // already done by Open: recorded, not rewritten
  });

  it('expired by the system closes the open to-dos the same way', async () => {
    const w = world([1, 2]);
    w.s.transitions.push(tr('draft_ready', 'expired', 'system:retention'));
    await w.run();
    expect(w.s.closes.sort()).toEqual(['1003', '1004']);
    expect(w.s.notes.find((n) => n.todoId === '1004')!.html).toContain('Expired (recorded by system:retention).');
  });

  it('transitions with no list effect write nothing (scored, rejected, drafting)', () => {
    for (const to of ['scored', 'rejected', 'opened', 'drafting', 'draft_ready', 'building']) expect(effectsFor(tr('new', to), L)).toEqual([]);
  });
});

describe('failure: Basecamp down, then recovery; three failures show the indicator', () => {
  it('a 500 leaves the effect pending and counted; the next run lands it once', async () => {
    const w = world([1, 2]);
    w.s.transitions.push(tr('draft_ready', 'submitted'));
    w.s.failNotes = 1;
    const down = await w.run();
    expect(down).toMatchObject({ pending: 1, failures: 1, outOfSync: false, written: 0 });
    expect(w.s.notes).toHaveLength(0);
    const up = await w.run();
    expect(up).toMatchObject({ pending: 0, written: 2 });
    expect(w.s.notes).toHaveLength(1); expect(w.s.closes).toEqual(['1003']);
  });

  it(`after ${OUT_OF_SYNC_AT} failures the row reads out of sync, from the keys alone`, async () => {
    const w = world([1, 2]);
    w.s.transitions.push(tr('draft_ready', 'submitted'));
    w.s.failTodos = true;
    for (let i = 1; i < OUT_OF_SYNC_AT; i++) expect((await w.run()).outOfSync).toBe(false);
    expect(await w.run()).toMatchObject({ failures: OUT_OF_SYNC_AT, outOfSync: true });
    expect(syncState(w.s.transitions, w.s.keys, L)).toEqual({ pending: 2, failures: OUT_OF_SYNC_AT, outOfSync: true }); // to-do 2 (if open) and to-do 3
    w.s.failTodos = false;
    expect(await w.run()).toMatchObject({ pending: 0, outOfSync: false });
  });

  it('a gate refusal leaves the to-do open and pending; the retry closes without posting the note again', async () => {
    const w = world([1, 2]);
    w.s.transitions.push(tr('draft_ready', 'submitted'));
    w.s.refuseClose = true;
    expect(await w.run()).toMatchObject({ pending: 1, failures: 1 });
    expect(w.s.notes).toHaveLength(1);
    w.s.refuseClose = false;
    await w.run();
    expect(w.s.notes).toHaveLength(1); expect(w.s.closes).toEqual(['1003']);
  });

  it('a to-do deleted by hand is a counted failure, never a crash', async () => {
    const w = world([1]);
    w.s.todos = w.s.todos.filter((t) => t.id !== 1003);
    w.s.transitions.push(tr('draft_ready', 'submitted'));
    const r = await w.run();
    expect(r).toMatchObject({ pending: 1, failures: 1 }); // to-do 2 closed first; only the deleted to-do 3 is left
    expect(console.warn).toHaveBeenCalledWith(expect.stringContaining('MissingTodoError'));
  });
});

describe('idempotency', () => {
  it('replaying every transition writes nothing new, and two runs at once write each effect once', async () => {
    const w = world([1]);
    w.s.transitions.push(tr('scored', 'opened'), tr('opened', 'submitted'), tr('submitted', 'interview'), tr('interview', 'lost', 'ali@colaberry.com', 'no budget'));
    await Promise.all([w.run(), w.run()]);
    const notes = w.s.notes.length; const closes = w.s.closes.length;
    expect(new Set(w.s.notes.map((n) => n.html + n.todoId)).size).toBe(notes);
    for (let i = 0; i < 3; i++) expect((await w.run()).written).toBe(0);
    expect([w.s.notes.length, w.s.closes.length]).toEqual([notes, closes]);
  });

  it('the notes carry our data only: job id and status, never marketplace text', () => {
    const html = effectsFor(tr('draft_ready', 'submitted'), L).map((e) => e.html).join('');
    expect(html).toContain('Upwork job ~0FAKE');
    expect(html).toContain('never submits');
  });
});

describe('catching up several transitions in one run (verifier finding, attempt 1)', () => {
  it('submitted then lost, both pending: lost closes only what is still open; nothing is written twice', async () => {
    const w = world([1]);
    w.s.transitions.push(tr('scored', 'opened'), tr('opened', 'submitted'), tr('submitted', 'lost', 'ali@colaberry.com', 'no budget'));
    const r = await w.run();
    for (const id of ['1002', '1003']) expect(w.s.notes.filter((n) => n.todoId === id)).toHaveLength(1);
    expect(w.s.notes.filter((n) => n.html.includes('Closed: lost.'))).toHaveLength(0);
    expect([...w.s.closes].sort()).toEqual(['1002', '1003', '1004']);
    expect(r).toMatchObject({ written: 6, pending: 0 });
    expect((await w.run()).written).toBe(0);
  });
});
