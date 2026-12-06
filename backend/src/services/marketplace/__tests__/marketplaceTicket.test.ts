import {
  addDaysToWeekday, addWorkdays, centralDay, ensureMarketplaceTicketWith, initialTodos, KEYS, listDescription, listMarker, listName,
  type MarketTicketDeps,
} from '../marketplaceTicket';
import { ensureMarketplaceTicket } from '../marketplaceTicketIo';
import { marketplaceBriefPage, type MarketplaceBriefData } from '../marketplaceBrief';
import type { Opportunity } from '../opportunityRepo';
import type { NewTicket, StoredTicket } from '../../board/ticketStore';

/** MK2.3: open = one list, 4 dated + assigned to-dos, Brief, score card, to-do 1 closed through the gate; resumable. */
const ID = '11111111-1111-4111-8111-111111111111';
const NOW = new Date('2026-12-04T15:00:00.000Z'); // Friday 9:00 AM Central
const JOB_TEXT = 'SECRET JOB DESCRIPTION TEXT';
const op = (o: Partial<Opportunity> = {}): Opportunity => ({
  id: ID, source: 'upwork', sourceJobId: '~0123', url: 'https://www.upwork.com/jobs/~0123', title: 'Fake title from Upwork', description: JOB_TEXT,
  budgetType: 'fixed', budgetMin: 6000, budgetMax: 6000, client: { payment_verified: true, hire_rate: 80, total_spent: 25000 }, skills: ['LLM'],
  proposalsCount: 4, postedAt: null, status: 'scored', score: 74, band: 'go',
  scoreBreakdown: [{ factor: 'budget', points: 20, max: 20, reason: 'Fixed $6,000 (5,000 or more)' }, { factor: 'speed_competition', points: 9, max: 15, reason: 'posted under 24 h ago 4, 4 proposals 5' }], matchedServiceIds: ['s1'], matchedCaseStudyIds: [],
  bcListId: null, bcListUrl: null, pulledBy: 'ali@colaberry.com', createdAt: NOW, updatedAt: NOW, contentFetchedAt: NOW, contentPurgedAt: null, contentExpired: false, ...o,
});

/** An in-memory Basecamp + store. `fail` makes the named step throw once. */
function world(start: Partial<Opportunity> = {}) {
  const s = {
    op: op(start) as Opportunity, lists: [] as Array<{ id: number; name: string; description: string; app_url: string }>,
    todos: [] as Array<{ id: number; listId: string; content: string; description: string; assignees: number[]; dueOn: string; completed: boolean }>,
    ticket: null as StoredTicket | null, keys: new Set<string>(), briefs: 0, cards: 0, fail: new Set<string>(), refuse: false, nextId: 100,
  };
  const boom = (step: string) => { if (s.fail.has(step)) { s.fail.delete(step); throw Object.assign(new Error(`${step} down`), { name: 'BcTimeoutError' }); } };
  const tick = () => new Promise((r) => setTimeout(r, 5));
  const deps: MarketTicketDeps = {
    opportunity: async () => s.op,
    services: async () => [{ id: 's1', name: 'RAG Build', description: 'x', priceMin: null, priceMax: null, priceUnit: null, typicalWeeks: null, demoUrl: null }],
    stored: async () => s.ticket,
    posted: async () => new Set(s.keys),
    findList: async (marker) => s.lists.find((l) => l.description.includes(marker)) ?? null,
    getList: async (listId) => s.lists.find((l) => String(l.id) === listId)!,
    createList: jest.fn(async (name: string, description: string) => { await tick(); boom('createList'); const l = { id: s.nextId++, name, description, app_url: `https://3.basecamp.com/3945211/buckets/49814305/todolists/${s.nextId}` }; s.lists.push(l); return l; }),
    todos: async (listId) => s.todos.filter((t) => t.listId === listId).map((t) => ({ id: t.id, content: t.content, description: t.description })),
    createTodo: jest.fn(async (listId: string, t) => { boom(`todo:${t.content}`); const x = { id: s.nextId++, listId, content: t.content, description: t.description, assignees: t.assigneeIds, dueOn: t.dueOn, completed: false }; s.todos.push(x); return { id: x.id }; }),
    personId: async (email) => (email === 'kes@colaberry.com' ? 555 : null),
    save: async (t: NewTicket) => { boom('save'); s.ticket ??= { ...t, id: 'tk1', kind: t.kind ?? null, listId: t.listId ?? null, createdAt: NOW.toISOString() }; return s.ticket; },
    saveBcList: async (_id, listId, url) => { s.op = { ...s.op, bcListId: listId, bcListUrl: url }; },
    transition: async (_id, to) => { s.op = { ...s.op, status: to }; },
    postBrief: jest.fn(async () => { boom('brief'); if (s.keys.has(KEYS.brief)) return 'already' as const; s.keys.add(KEYS.brief); s.briefs += 1; return 'posted' as const; }),
    postScoreCard: jest.fn(async () => { boom('card'); s.cards += 1; }),
    claim: async (_t, k) => (s.keys.has(k) ? false : (s.keys.add(k), true)),
    release: async (_t, k) => { s.keys.delete(k); },
    close: jest.fn(async (todoId: string) => { boom('close'); if (s.refuse) return { ok: false as const, rule: 1 as const, reason: 'one PDF' }; s.todos.find((t) => String(t.id) === todoId)!.completed = true; return { ok: true as const, already: false }; }),
    project: () => '49814305',
    now: () => NOW,
  };
  return { s, deps };
}

let warn: jest.SpyInstance, info: jest.SpyInstance;
beforeEach(() => { warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined); info = jest.spyOn(console, 'log').mockImplementation(() => undefined); });
afterEach(() => { warn.mockRestore(); info.mockRestore(); });

describe('open, then open again', () => {
  it('first press: one list, 4 dated and assigned to-dos, Brief + score card on to-do 1, to-do 1 closed, opened as the person', async () => {
    const { s, deps } = world();
    const out = await ensureMarketplaceTicketWith(ID, 'kes@colaberry.com', deps);
    expect(out).toEqual({ kind: 'opened', url: s.lists[0].app_url, pending: [] });
    expect(s.lists).toHaveLength(1);
    expect(s.todos.map((t) => [t.content, t.dueOn])).toEqual([
      ['Brief and score', '2026-12-04'], ['Draft proposal', '2026-12-07'], ['Review and submit on Upwork (person only)', '2026-12-08'], ['Outcome: won or lost', '2026-12-18'],
    ]);
    for (const t of s.todos) expect(t.assignees).toEqual([17454835, 555]);
    expect(s.briefs).toBe(1); expect(s.cards).toBe(1);
    expect(s.todos[0].completed).toBe(true);
    expect(s.op).toMatchObject({ status: 'opened', bcListId: String(s.lists[0].id), bcListUrl: s.lists[0].app_url });
    expect(s.ticket).toMatchObject({ subjectType: 'marketplace', subjectId: ID, todoId: String(s.todos[0].id), bucket: '49814305' });
  });
  it('second press: 200 with the same URL and nothing new written to Basecamp', async () => {
    const { s, deps } = world();
    const first = await ensureMarketplaceTicketWith(ID, 'ali@colaberry.com', deps);
    const second = await ensureMarketplaceTicketWith(ID, 'ali@colaberry.com', deps);
    expect(second).toEqual({ kind: 'exists', url: (first as { url: string }).url, pending: [] });
    expect(deps.createList).toHaveBeenCalledTimes(1);
    expect(deps.createTodo).toHaveBeenCalledTimes(4);
    expect(deps.postBrief).toHaveBeenCalledTimes(1);
    expect(deps.close).toHaveBeenCalledTimes(1);
    expect(s.todos[0].assignees).toEqual([17454835]); // a clicker not in the project: Ali alone, never unassigned
  });
  it('two presses at once: exactly one list (the inflight guard)', async () => {
    const { s, deps } = world();
    const [a, b] = await Promise.all([ensureMarketplaceTicket(ID, 'ali@colaberry.com', deps), ensureMarketplaceTicket(ID, 'ali@colaberry.com', deps)]);
    expect(a).toEqual(b);
    expect(s.lists).toHaveLength(1);
    expect(s.todos).toHaveLength(4);
  });
  it('an auto-rejected job can still be opened by an approver', async () => {
    const { s, deps } = world({ status: 'rejected', band: 'pass', score: 30 });
    expect((await ensureMarketplaceTicketWith(ID, 'ali@colaberry.com', deps)).kind).toBe('opened');
    expect(s.op.status).toBe('opened');
  });
  it('unknown id: not_found; an unscored or finished job: not_scored, nothing written', async () => {
    const none = world(); none.deps.opportunity = async () => null;
    expect(await ensureMarketplaceTicketWith(ID, 'a@b.co', none.deps)).toEqual({ kind: 'not_found' });
    for (const status of ['new', 'lost', 'expired']) {
      const { s, deps } = world({ status });
      expect((await ensureMarketplaceTicketWith(ID, 'a@b.co', deps)).kind).toBe('not_scored');
      expect(s.lists).toHaveLength(0);
    }
  });
});

describe('a Basecamp failure at each step resumes on the next press without duplicates', () => {
  it.each(['createList', 'todo:Brief and score', 'todo:Draft proposal', 'todo:Outcome: won or lost'])('fails at %s, then the retry finishes: 1 list, 4 to-dos', async (step) => {
    const { s, deps } = world();
    s.fail.add(step);
    const first = await ensureMarketplaceTicketWith(ID, 'ali@colaberry.com', deps);
    expect(first.kind).toBe('failed');
    expect(s.ticket).toBeNull();
    expect(s.op.status).toBe('scored');
    const second = await ensureMarketplaceTicketWith(ID, 'ali@colaberry.com', deps);
    expect(second.kind).toBe('opened');
    expect(s.lists).toHaveLength(1);
    expect(s.todos).toHaveLength(4);
    expect(new Set(s.todos.map((t) => t.content)).size).toBe(4);
  });
  it.each([['brief', ['Brief', 'Close to-do 1']], ['card', ['Score card', 'Close to-do 1']], ['close', ['Close to-do 1']]])('fails at %s: opened with pending, the next press finishes it once', async (step, pending) => {
    const { s, deps } = world();
    s.fail.add(step);
    const first = await ensureMarketplaceTicketWith(ID, 'ali@colaberry.com', deps);
    expect(first).toMatchObject({ kind: 'opened', pending });
    expect(s.todos[0].completed).toBe(false);
    const second = await ensureMarketplaceTicketWith(ID, 'ali@colaberry.com', deps);
    expect(second).toMatchObject({ kind: 'exists', pending: [] });
    expect(s.briefs).toBe(1); expect(s.cards).toBe(1);
    expect(s.todos[0].completed).toBe(true);
    expect(s.lists).toHaveLength(1);
  });
  it('the Brief poster answers not_found: it is pending, never silently skipped', async () => {
    const { deps } = world();
    deps.postBrief = jest.fn(async () => 'not_found' as const);
    expect(await ensureMarketplaceTicketWith(ID, 'ali@colaberry.com', deps)).toMatchObject({ kind: 'opened', pending: ['Brief', 'Close to-do 1'] });
  });
  it('the gate refuses the close: to-do 1 stays open, the key is released, and it says so', async () => {
    const { s, deps } = world();
    s.refuse = true;
    const out = await ensureMarketplaceTicketWith(ID, 'ali@colaberry.com', deps);
    expect(out).toMatchObject({ kind: 'opened', pending: ['Close to-do 1 (the two-PDF gate refused)'] });
    expect(s.keys.has(KEYS.close)).toBe(false);
    expect(s.todos[0].completed).toBe(false);
  });
});

describe('Upwork text never reaches Basecamp', () => {
  it('the list name and description carry the id, link, score and our reasons, never the title or the job text', async () => {
    const { s, deps } = world();
    await ensureMarketplaceTicketWith(ID, 'ali@colaberry.com', deps);
    const l = s.lists[0];
    expect(l.name).toBe('Upwork · job ~0123 · 74');
    expect(l.description).toContain(listMarker(ID));
    expect(l.description).toContain('https://www.upwork.com/jobs/~0123');
    expect(l.description).toContain('Fixed budget, 5,000 or more');
    expect(l.description).toContain('proposals under 10 5');
    expect(l.description).not.toMatch(/6,000|\$\d|4 proposals/); // MK2.6 production finding: the budget figure reached the list
    for (const text of [JOB_TEXT, 'Fake title from Upwork']) expect(JSON.stringify(s.lists) + JSON.stringify(s.todos)).not.toContain(text);
  });
  it('the Basecamp copy of the Brief has no job title, description, skills, budget or client figures', () => {
    const data: MarketplaceBriefData = { opportunity: op({ proposalsCount: 40, client: { hire_rate: 10 } }), services: [], caseStudies: [], events: [] };
    const bc = marketplaceBriefPage(data, NOW, 'basecamp').html;
    for (const text of [JOB_TEXT, 'Fake title from Upwork', 'LLM', '6,000', '10%', '40 proposals', '4 proposals']) expect(bc).not.toContain(text);
    expect(bc).toContain('Fixed budget, 5,000 or more');
    expect(bc).toContain('Upwork job ~0123');
    expect(bc).toContain('Client rarely hires.');
    expect(marketplaceBriefPage(data, NOW, 'board').html).toContain(JOB_TEXT);
  });
  it('escapes everything it does write', () => {
    expect(listDescription(op({ scoreBreakdown: [{ factor: '<b>', points: 1, max: 2, reason: '<script>x</script>' }] }), [])).not.toMatch(/<script>|<b>/);
    expect(listDescription(op({ url: 'javascript:alert(1)' }), [])).toContain('no link stored');
  });
});

describe('names and dates', () => {
  it('list name: platform, id, score; at most 120 characters, even with a 200-character id', () => {
    expect(listName({ source: 'manual', sourceJobId: 'abc', score: null })).toBe('Marketplace · job abc · unscored');
    expect(listName({ source: 'upwork', sourceJobId: 'x'.repeat(200), score: 74 }).length).toBeLessThanOrEqual(120);
  });
  it('working days skip the weekend; +14 lands on a weekday; today is the Central date', () => {
    expect(addWorkdays('2026-12-04', 1)).toBe('2026-12-07'); // Fri + 1 = Mon
    expect(addWorkdays('2026-12-05', 0)).toBe('2026-12-07'); // Saturday -> Monday
    expect(addDaysToWeekday('2026-12-06', 14)).toBe('2026-12-21'); // Sun + 14 = Sun -> Mon
    expect(centralDay(new Date('2026-12-05T03:00:00Z'))).toBe('2026-12-04'); // 9 PM Friday Central
    expect(initialTodos({ source: 'upwork' }, NOW).map((t) => t.step)).toEqual([1, 2, 3, 4]);
  });
});
