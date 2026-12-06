import { writeLadderWith, KEYS, type LadderDeps } from '../buildLadderWrite';
import { stepMarker } from '../marketplaceTicket';
import type { BuildSpec } from '../buildLadder';
import type { Opportunity } from '../opportunityRepo';
import type { StoredTicket } from '../../board/ticketStore';
import { specJson } from './ladderFixtures';
import { writeLadder } from '../buildLadderIo';

/** MK3.2 (CC-20261206-ab28): Won writes one whole ladder, resumably; a model failure writes nothing. */
const OPP = '11111111-1111-4111-8111-111111111111';
const NOW = new Date('2026-12-04T16:00:00.000Z');
const op = (o: Partial<Opportunity> = {}): Opportunity => ({ id: OPP, source: 'upwork', sourceJobId: '~0FAKE', score: 74, status: 'won', bcListUrl: 'https://3.basecamp.com/x/todolists/900', matchedServiceIds: [], ...o } as unknown as Opportunity);
const TICKET = { id: 'tk1', subjectType: 'marketplace', subjectId: OPP, listId: '900', todoId: '901' } as unknown as StoredTicket;

function world(start: Partial<Opportunity> = {}) {
  const s = {
    op: op(start), scope: 'Build a fake policy assistant for support staff.' as string | null, spec: null as BuildSpec | null,
    replies: [specJson(4)] as Array<string | Error>, modelCalls: 0, keys: new Set<string>(),
    groups: [] as Array<{ id: number; name: string }>, todos: new Map<string, Array<{ id: number; content: string; description: string; assignees: number[]; dueOn: string }>>(),
    notes: [] as string[], failCreateAt: -1, creates: 0, nextId: 2000, buildingCalls: 0, failBuilding: false,
  };
  s.todos.set('900', [4].map((n) => ({ id: 1004, content: 'Outcome: won or lost', description: stepMarker(n), assignees: [1], dueOn: '2026-12-18' })));
  const deps: LadderDeps = {
    opportunity: async () => s.op, ticket: async () => TICKET, scope: async () => s.scope, services: async () => [],
    savedSpec: async () => s.spec, saveSpec: async (_id, spec) => { s.spec = s.spec ?? spec; return s.spec; },
    model: async () => { s.modelCalls++; const r = s.replies.shift() ?? specJson(4); if (r instanceof Error) throw r; return r; },
    assignees: async () => [17454835, 555],
    posted: async () => new Set(s.keys), claim: async (_t, k) => { if (s.keys.has(k)) return false; s.keys.add(k); return true; },
    groups: async () => [...s.groups], createGroup: async (_l, name) => { const g = { id: s.nextId++, name }; s.groups.push(g); s.todos.set(String(g.id), []); return g; },
    todos: async (listId) => [...(s.todos.get(listId) ?? [])],
    createTodo: async (listId, t) => {
      if (s.creates++ === s.failCreateAt) throw Object.assign(new Error('Basecamp 503'), { name: 'BcHttpError' });
      const made = { id: s.nextId++, content: t.content, description: t.description, assignees: t.assigneeIds, dueOn: t.dueOn };
      s.todos.get(listId)!.push(made); return made;
    },
    note: async (_id, html) => { s.notes.push(html); },
    building: async () => { s.buildingCalls++; if (s.failBuilding) throw new Error('db down'); s.op = { ...s.op, status: 'building' } as Opportunity; },
  };
  const ladderTodos = () => s.groups.flatMap((g) => s.todos.get(String(g.id)) ?? []);
  return { s, deps, ladderTodos, run: () => writeLadderWith(OPP, 'kes@colaberry.com', deps, NOW) };
}

beforeEach(() => jest.spyOn(console, 'warn').mockImplementation(() => undefined));
afterEach(() => jest.restoreAllMocks());

describe('happy: Won writes the ladder', () => {
  it('3 groups, every to-do assigned, dated and run-lined; status moves to building; a note on Outcome', async () => {
    const w = world();
    const out = await w.run();
    expect(out).toMatchObject({ kind: 'written', groups: 3, todos: 10 }); // 2 control + 4 build + 4 ship
    expect(w.s.groups.map((g) => g.name)).toEqual(['Build · Control (Upwork job ~0FAKE)', 'Build · Release 1 (Upwork job ~0FAKE)', 'Build · Ship (Upwork job ~0FAKE)']);
    for (const t of w.ladderTodos()) {
      expect(t.assignees).toEqual([17454835, 555]);
      expect(t.dueOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      if (!t.content.includes('[Human]')) expect(t.description).toContain(`/loop-architect Execute Basecamp ticket ${t.content.split(' ')[0]}`);
    }
    expect(w.s.buildingCalls).toBe(1);
    expect(w.s.notes[0]).toContain('Build ladder written');
    expect(w.s.keys.has(KEYS.done)).toBe(true);
  });
});

describe('idempotency: Won twice writes one ladder', () => {
  it('the second press writes nothing and does not ask the model again', async () => {
    const w = world();
    await w.run();
    const n = w.ladderTodos().length;
    const again = await w.run();
    expect(again.kind).toBe('exists');
    expect(w.ladderTodos()).toHaveLength(n);
    expect(w.s.groups).toHaveLength(3);
    expect(w.s.modelCalls).toBe(1);
  });
});

describe('failure', () => {
  it('model timeout: nothing stored, nothing written, status stays won (Retry ladder works after)', async () => {
    const w = world();
    w.s.replies = [Object.assign(new Error('timeout'), { name: 'APIConnectionTimeoutError' })];
    expect((await w.run()).kind).toBe('model_failed');
    expect(w.s.spec).toBeNull(); expect(w.s.groups).toHaveLength(0); expect(w.s.buildingCalls).toBe(0);
    expect((await w.run()).kind).toBe('written');
  });

  it('unusable model JSON is a model failure too', async () => {
    const w = world();
    w.s.replies = ['{"goal": "x"}'];
    expect((await w.run()).kind).toBe('model_failed');
    expect(w.s.groups).toHaveLength(0);
  });

  it('Basecamp failure mid-write: partial; the resume finishes the SAME ladder with no duplicates and no second model call', async () => {
    const w = world();
    w.s.failCreateAt = 4;
    const first = await w.run();
    expect(first.kind).toBe('partial');
    expect(w.s.buildingCalls).toBe(0);
    const mid = w.ladderTodos().length;
    expect(mid).toBe(4);
    const second = await w.run();
    expect(second.kind).toBe('written');
    const codes = w.ladderTodos().map((t) => t.content.split(' ')[0]);
    expect(codes).toHaveLength(10); expect(new Set(codes).size).toBe(10);
    expect(w.s.groups).toHaveLength(3);
    expect(w.s.modelCalls).toBe(1);
  });

  it('a failed move to building is finished by the next press', async () => {
    const w = world();
    w.s.failBuilding = true;
    expect((await w.run()).kind).toBe('partial');
    w.s.failBuilding = false;
    expect((await w.run()).kind).toBe('exists');
    expect(w.s.op.status).toBe('building');
    expect(w.s.notes).toHaveLength(1);
  });
});

describe('refusals', () => {
  it.each([['not won', { status: 'submitted' }, 'not_won']] as const)('%s', async (_l, start, kind) => {
    expect((await world(start as Partial<Opportunity>).run()).kind).toBe(kind);
  });
  it('no scope note, no list, unknown id', async () => {
    const w = world(); w.s.scope = '  ';
    expect((await w.run()).kind).toBe('no_scope');
    expect(w.s.modelCalls).toBe(0);
    const n = world(); n.deps.ticket = async () => null;
    expect((await n.run()).kind).toBe('no_list');
    const g = world(); g.deps.opportunity = async () => null;
    expect((await g.run()).kind).toBe('not_found');
  });
});

describe('two presses at once (in process)', () => {
  it('share ONE run: one model call, one ladder, both get the same answer', async () => {
    const w = world();
    const [a, b] = await Promise.all([writeLadder(OPP, 'kes@colaberry.com', w.deps), writeLadder(OPP, 'kes@colaberry.com', w.deps)]);
    expect(a).toBe(b);
    expect(w.s.modelCalls).toBe(1);
    expect(w.ladderTodos()).toHaveLength(10);
  });
});
