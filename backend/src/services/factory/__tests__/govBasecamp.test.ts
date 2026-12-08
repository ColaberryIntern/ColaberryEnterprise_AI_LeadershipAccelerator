/**
 * GV3.3 govBasecamp: each event, duplicates, concurrency, 429 then success, 500 exhausted, 401 not retried, a POST that
 * landed but timed out, and the pure planners. Basecamp is an in-memory fake behind the GovBcClient interface.
 */
import { centralTime, needsTitle, planGovEvent, planNeedsOps } from '../govBasecamp';
import { GovBcError, type BcTodo, type GovBcClient } from '../govBasecampClient';
import { backoffMs, isRetryable, runGovEvent, MAX_ATTEMPTS, type GovBasecampDeps } from '../govBasecampRunner';
import type { ClaimResult, GovBcEventStore } from '../govBasecampStore';

const PDF = (tag: string): Buffer => Buffer.from(`%PDF-1.7 ${tag}`);
const P = 'proj-1';
const TITLE = 'Texas DIR AI Pilot';

type Method = keyof GovBcClient;

function fakeBasecamp() {
  const comments: { id: string; todoId: string; html: string }[] = [];
  const todos = new Map<string, BcTodo & { listId: string; description: string; assignee: string; dueOn: string }>();
  todos.set('T1', { id: 'T1', title: `Proposal: ${TITLE}`, completed: false, listId: 'L1', description: 'Gov project id: proj-1', assignee: 'ali', dueOn: '2026-12-30' });
  const uploads: string[] = [];
  const calls: Method[] = [];
  const failures = new Map<Method, Error[]>();
  let seq = 0;
  const gate: { refuse: string | null } = { refuse: null };
  const failOr = (m: Method): void => {
    calls.push(m);
    const q = failures.get(m);
    if (q?.length) throw q.shift();
  };
  const client: GovBcClient = {
    async findCommentWithMarker(todoId, marker) { failOr('findCommentWithMarker'); return comments.find((c) => c.todoId === todoId && c.html.includes(marker))?.id ?? null; },
    async postComment(todoId, html) { failOr('postComment'); const id = `C${++seq}`; comments.push({ id, todoId, html }); return id; },
    async uploadPdf(name) { failOr('uploadPdf'); uploads.push(name); return `sgid-${++seq}`; },
    async findTodoWithMarker(listId, marker) {
      failOr('findTodoWithMarker');
      const t = [...todos.values()].find((x) => x.listId === listId && x.description.includes(marker));
      return t ? { id: t.id, title: t.title, completed: t.completed } : null;
    },
    async getTodo(id) { failOr('getTodo'); const t = todos.get(id); if (!t) throw new GovBcError('nf', 404, 'NotFoundError'); return { id: t.id, title: t.title, completed: t.completed }; },
    async createTodo(listId, t) { failOr('createTodo'); const id = `N${++seq}`; todos.set(id, { id, title: t.title, completed: false, listId, description: t.description, assignee: t.assigneeEmail, dueOn: t.dueOn }); return id; },
    async retitleTodo(id, title) { failOr('retitleTodo'); todos.get(id)!.title = title; },
    async closeTicketGated(id) {
      failOr('closeTicketGated');
      const t = todos.get(id)!;
      if (t.completed) return { closed: false, refusal: null };
      if (gate.refuse) return { closed: false, refusal: gate.refuse };
      t.completed = true; return { closed: true, refusal: null };
    },
  };
  return { client, comments, todos, uploads, calls, gate, fail: (m: Method, ...e: Error[]) => failures.set(m, [...(failures.get(m) ?? []), ...e]) };
}

function memStore(): GovBcEventStore & { rows: Map<string, { status: string; bcId: string | null }> } {
  const rows = new Map<string, { status: string; bcId: string | null }>();
  const k = (p: string, key: string): string => `${p}|${key}`;
  return {
    rows,
    async claim(p, key): Promise<ClaimResult> {
      const r = rows.get(k(p, key));
      if (!r) { rows.set(k(p, key), { status: 'pending', bcId: null }); return 'claimed'; }
      return r.status === 'done' ? 'done' : 'busy';
    },
    async markDone(p, key, bcId) { rows.set(k(p, key), { status: 'done', bcId }); },
    async release(p, key) { if (rows.get(k(p, key))?.status === 'pending') rows.delete(k(p, key)); },
    async bcId(p, key) { const r = rows.get(k(p, key)); return r?.status === 'done' ? r.bcId : null; },
  };
}

function setup(over: Partial<GovBasecampDeps> = {}) {
  const bc = fakeBasecamp();
  const store = memStore();
  const sleeps: number[] = [];
  const renders: string[] = [];
  const deps: GovBasecampDeps = {
    ticket: async (id) => (id === P ? { todoId: 'T1', listId: 'L1', bucket: '24865175' } : null),
    client: () => bc.client,
    store,
    renderBriefPdf: async ({ phase }) => { renders.push(phase); return PDF(`brief-${phase}`); },
    renderResultSummaryPdf: async ({ result }) => { renders.push(`result-${result}`); return PDF(`result-${result}`); },
    readFile: async (p) => { if (p === '/tmp/receipt.pdf') return PDF('receipt'); throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' }); },
    sleep: async (ms) => { sleeps.push(ms); },
    now: () => new Date('2026-12-08T15:40:00Z'),
    leadEmail: () => 'sharath@colaberry.com',
    ...over,
  };
  return { bc, store, sleeps, renders, deps };
}

const phaseEnd = (extra: Record<string, unknown> = {}) => ({ type: 'phase_end', projectId: P, contractTitle: TITLE, phase: 'orient',
  takeaway: 'Bid is a fit; 3 needs for Sharath.', brief: { bytes: PDF('orient'), name: 'orient-brief' }, ...extra });
const approval = (extra: Record<string, unknown> = {}) => ({ type: 'approval_recorded', projectId: P, contractTitle: TITLE, what: 'gold_gate',
  approvalId: 'appr-1', approverName: 'Ali Muwwakkil', approverEmail: 'ali@colaberry.com', at: '2026-12-08T15:40:00Z', ...extra });
const submitted = (extra: Record<string, unknown> = {}) => ({ type: 'submitted', projectId: P, contractTitle: TITLE, at: '2026-12-10T21:05:00Z',
  receipt: { path: '/tmp/receipt.pdf' }, packageSummary: { bytes: PDF('summary') }, finalBrief: { bytes: PDF('final') }, ...extra });

describe('phase_end', () => {
  it('posts one takeaway-first comment with the Brief PDF attached, and a duplicate posts nothing', async () => {
    const { bc, deps } = setup();
    const r1 = await runGovEvent(phaseEnd(), deps);
    expect(r1).toEqual({ outcome: 'posted', writes: 2 });
    expect(bc.comments).toHaveLength(1);
    expect(bc.comments[0].html.startsWith('<p><strong>Takeaway: Bid is a fit')).toBe(true);
    expect(bc.comments[0].html).toContain('<bc-attachment sgid="sgid-1">');
    expect(bc.comments[0].html).toContain(`gov-evt:${P}:phase:orient`);
    expect(bc.uploads).toEqual(['orient-brief.pdf']);
    const r2 = await runGovEvent(phaseEnd(), deps);
    expect(r2).toEqual({ outcome: 'already', writes: 0 });
    expect(bc.comments).toHaveLength(1);
  });

  it('renders the Brief when none is given; each phase posts its own comment', async () => {
    const { bc, renders, deps } = setup();
    await runGovEvent(phaseEnd({ brief: undefined }), deps);
    await runGovEvent(phaseEnd({ brief: undefined, phase: 'draft' }), deps);
    expect(renders).toEqual(['orient', 'draft']);
    expect(bc.comments).toHaveLength(2);
  });

  it('a Brief render failure claims nothing; the next fire posts', async () => {
    let broken = true;
    const { bc, store, deps } = setup({ renderBriefPdf: async () => { if (broken) throw new Error('chrome down'); return PDF('ok'); } });
    const r1 = await runGovEvent(phaseEnd({ brief: undefined }), deps);
    expect(r1).toMatchObject({ outcome: 'failed', errorClass: 'BriefRenderError' });
    expect(store.rows.size).toBe(0);
    broken = false;
    expect((await runGovEvent(phaseEnd({ brief: undefined }), deps)).outcome).toBe('posted');
    expect(bc.comments).toHaveLength(1);
  });

  it('rejects a file that is not a PDF and an unreadable path, posting nothing', async () => {
    const { bc, deps } = setup();
    expect(await runGovEvent(phaseEnd({ brief: { bytes: Buffer.from('<html>') } }), deps)).toMatchObject({ outcome: 'failed', errorClass: 'PdfInvalid' });
    expect(await runGovEvent(phaseEnd({ brief: { path: '/nope.pdf' } }), deps)).toMatchObject({ outcome: 'failed', errorClass: 'PdfReadError' });
    expect(await runGovEvent(phaseEnd({ brief: { bytes: Buffer.alloc(0) } }), deps)).toMatchObject({ outcome: 'failed', errorClass: 'PdfInvalid' });
    expect(bc.comments).toHaveLength(0);
  });

  it('two fires at the same moment post one comment', async () => {
    const { bc, deps } = setup();
    const [a, b] = await Promise.all([runGovEvent(phaseEnd(), deps), runGovEvent(phaseEnd(), deps)]);
    expect([a.outcome, b.outcome].sort()).toEqual(['in_flight', 'posted']);
    expect(bc.comments).toHaveLength(1);
  });
});

describe('needs to-do for Sharath', () => {
  it('opens ONE to-do, updates N, says Nothing waiting on the last answer (never closed), and counts again for new needs', async () => {
    const { bc, deps } = setup();
    const base = { projectId: P, contractTitle: TITLE };
    expect((await runGovEvent({ ...base, type: 'needs_open', count: 3, dueOn: '2026-12-12' }, deps)).outcome).toBe('posted');
    const mine = () => [...bc.todos.values()].filter((t) => t.id !== 'T1');
    expect(mine()).toHaveLength(1);
    expect(mine()[0]).toMatchObject({ title: 'Answer 3 needs for Texas DIR AI Pilot', assignee: 'sharath@colaberry.com', dueOn: '2026-12-12', listId: 'L1' });

    expect(await runGovEvent({ ...base, type: 'needs_open', count: 3 }, deps)).toEqual({ outcome: 'already', writes: 0 });
    await runGovEvent({ ...base, type: 'needs_open', count: 5 }, deps);
    expect(mine()[0].title).toBe('Answer 5 needs for Texas DIR AI Pilot');
    await runGovEvent({ ...base, type: 'needs_answered', remaining: 1 }, deps);
    expect(mine()[0]).toMatchObject({ title: 'Answer 1 need for Texas DIR AI Pilot', completed: false });
    expect(await runGovEvent({ ...base, type: 'needs_answered', remaining: 0 }, deps)).toEqual({ outcome: 'posted', writes: 1 });
    expect(mine()[0]).toMatchObject({ title: 'Nothing waiting: every need is answered for Texas DIR AI Pilot', completed: false });
    expect(bc.calls).not.toContain('closeTicketGated');
    expect(await runGovEvent({ ...base, type: 'needs_answered', remaining: 0 }, deps)).toEqual({ outcome: 'already', writes: 0 });

    await runGovEvent({ ...base, type: 'needs_open', count: 2 }, deps);
    expect(mine()).toHaveLength(1);
    expect(mine()[0]).toMatchObject({ title: 'Answer 2 needs for Texas DIR AI Pilot', completed: false });
  });

  it('defaults the due date to 3 days out; zero needs never creates a to-do', async () => {
    const { bc, deps } = setup();
    await runGovEvent({ projectId: P, contractTitle: TITLE, type: 'needs_answered', remaining: 0 }, deps);
    expect(bc.todos.size).toBe(1);
    await runGovEvent({ projectId: P, contractTitle: TITLE, type: 'needs_open', count: 1 }, deps);
    expect([...bc.todos.values()][1].dueOn).toBe('2026-12-11');
  });

  it('adopts a to-do Basecamp already holds (ledger lost) instead of opening a second', async () => {
    const { bc, store, deps } = setup();
    await runGovEvent({ projectId: P, contractTitle: TITLE, type: 'needs_open', count: 2 }, deps);
    store.rows.clear();
    await runGovEvent({ projectId: P, contractTitle: TITLE, type: 'needs_open', count: 4 }, deps);
    expect(bc.todos.size).toBe(2);
    expect([...bc.todos.values()][1].title).toBe('Answer 4 needs for Texas DIR AI Pilot');
    expect(store.rows.get(`${P}|needs_todo`)?.status).toBe('done');
  });

  it('fails clearly when the ticket has no list', async () => {
    const { deps } = setup({ ticket: async () => ({ todoId: 'T1', listId: null, bucket: 'b' }) });
    expect(await runGovEvent({ projectId: P, contractTitle: TITLE, type: 'needs_open', count: 1 }, deps)).toMatchObject({ outcome: 'failed', errorClass: 'NoContractList' });
  });
});

describe('approval_recorded', () => {
  it('names who approved what and when in Central time, once per approval', async () => {
    const { bc, deps } = setup();
    await runGovEvent(approval(), deps);
    await runGovEvent(approval(), deps);
    expect(bc.comments).toHaveLength(1);
    expect(bc.comments[0].html).toContain('Takeaway: Ali Muwwakkil approved the gold gate.');
    expect(bc.comments[0].html).toContain('on Dec 8, 9:40 AM CT');
    await runGovEvent(approval({ approvalId: 'appr-2', what: 'client_email' }), deps);
    expect(bc.comments).toHaveLength(2);
    expect(bc.comments[1].html).toContain('approved the client email');
  });

  it('escapes HTML in names and notes', async () => {
    const { bc, deps } = setup();
    await runGovEvent(approval({ approverName: '<script>x</script>', note: 'a & b' }), deps);
    expect(bc.comments[0].html).not.toContain('<script>');
    expect(bc.comments[0].html).toContain('a &amp; b');
  });
});

describe('submitted', () => {
  it('attaches the receipt, final Brief and package summary, then closes the ticket; a duplicate writes nothing', async () => {
    const { bc, deps } = setup();
    expect(await runGovEvent(submitted(), deps)).toEqual({ outcome: 'posted', writes: 5 });
    expect(bc.uploads).toHaveLength(3);
    expect(bc.comments[0].html.match(/<bc-attachment/g)).toHaveLength(3);
    expect(bc.comments[0].html).toContain('submitted on Dec 10, 3:05 PM CT');
    expect(bc.todos.get('T1')!.completed).toBe(true);
    expect(await runGovEvent(submitted(), deps)).toEqual({ outcome: 'already', writes: 0 });
    expect(bc.comments).toHaveLength(1);
  });

  it('never closes when the comment fails; a failed close is retried on the next fire without a second comment', async () => {
    const { bc, deps } = setup();
    bc.fail('postComment', new GovBcError('x', 422, 'ValidationError'));
    expect((await runGovEvent(submitted(), deps)).outcome).toBe('failed');
    expect(bc.todos.get('T1')!.completed).toBe(false);
    const e500 = () => new GovBcError('x', 500, 'UpstreamUnavailable');
    bc.fail('closeTicketGated', e500(), e500(), e500());
    expect((await runGovEvent(submitted(), deps)).outcome).toBe('failed');
    expect(bc.comments).toHaveLength(1);
    expect(bc.todos.get('T1')!.completed).toBe(false);
    expect(await runGovEvent(submitted(), deps)).toEqual({ outcome: 'posted', writes: 1 });
    expect(bc.comments).toHaveLength(1);
    expect(bc.todos.get('T1')!.completed).toBe(true);
  });

  it('requires both close PDFs (receipt and package summary)', async () => {
    const { bc, deps } = setup();
    expect((await runGovEvent(submitted({ packageSummary: undefined }), deps)).outcome).toBe('invalid');
    expect(bc.calls).toHaveLength(0);
  });
});

describe('retry policy', () => {
  it('429 then success: waits Retry-After, posts once', async () => {
    const { bc, sleeps, deps } = setup();
    bc.fail('postComment', new GovBcError('slow down', 429, 'RateLimitError', 7));
    expect((await runGovEvent(approval(), deps)).outcome).toBe('posted');
    expect(sleeps).toEqual([7000]);
    expect(bc.comments).toHaveLength(1);
  });

  it('500 exhausted: 3 attempts with 1 s then 2 s backoff, failed, left retryable', async () => {
    const { bc, sleeps, store, deps } = setup();
    const e = () => new GovBcError('boom', 500, 'UpstreamUnavailable');
    bc.fail('postComment', e(), e(), e());
    const r = await runGovEvent(approval(), deps);
    expect(r).toMatchObject({ outcome: 'failed', errorClass: 'UpstreamUnavailable' });
    expect(bc.calls.filter((c) => c === 'postComment')).toHaveLength(MAX_ATTEMPTS);
    expect(sleeps).toEqual([1000, 2000]);
    expect(store.rows.size).toBe(0);
    expect((await runGovEvent(approval(), deps)).outcome).toBe('posted');
    expect(bc.comments).toHaveLength(1);
  });

  it('401 is not retried', async () => {
    const { bc, sleeps, deps } = setup();
    bc.fail('postComment', new GovBcError('unauthorized', 401, 'AuthError'));
    expect(await runGovEvent(approval(), deps)).toMatchObject({ outcome: 'failed', errorClass: 'AuthError' });
    expect(bc.calls.filter((c) => c === 'postComment')).toHaveLength(1);
    expect(sleeps).toEqual([]);
  });

  it('a POST that landed but timed out is adopted on retry, not posted twice', async () => {
    const { bc, deps } = setup();
    const real = bc.client.postComment;
    let first = true;
    bc.client.postComment = async (todoId, html) => {
      const id = await real(todoId, html);
      if (first) { first = false; throw new GovBcError('timed out', 0, 'TimeoutError'); }
      return id;
    };
    expect((await runGovEvent(approval(), deps)).outcome).toBe('already');
    expect(bc.comments).toHaveLength(1);
  });

  it('the identity refusal and unknown errors are not retried', () => {
    expect(isRetryable(new GovBcError('x', 0, 'BasecampIdentityMismatch'))).toBe(false);
    expect(isRetryable(new TypeError('x'))).toBe(false);
    expect(isRetryable(new GovBcError('x', 404, 'NotFoundError'))).toBe(false);
    expect(isRetryable(new GovBcError('x', 503, 'UpstreamUnavailable'))).toBe(true);
    expect(backoffMs(new GovBcError('x', 429, 'RateLimitError', 999), 0)).toBe(30_000);
    expect(backoffMs(new GovBcError('x', 429, 'RateLimitError', null), 1)).toBe(2000);
  });
});

describe('boundaries', () => {
  it('rejects malformed events without touching Basecamp', async () => {
    const { bc, deps } = setup();
    for (const bad of [null, {}, { type: 'nope', projectId: P, contractTitle: TITLE }, phaseEnd({ phase: 'review' }), phaseEnd({ takeaway: '' }),
      approval({ approverEmail: 'not-an-email' }), { projectId: P, contractTitle: TITLE, type: 'needs_open', count: -1 },
      phaseEnd({ brief: { bytes: PDF('a'), path: '/x.pdf' } })]) {
      expect((await runGovEvent(bad, deps)).outcome).toBe('invalid');
    }
    expect(bc.calls).toHaveLength(0);
  });

  it('a contract with no ticket writes nothing', async () => {
    const { bc, deps } = setup();
    expect(await runGovEvent({ ...approval(), projectId: 'other' }, deps)).toMatchObject({ outcome: 'no_ticket' });
    expect(bc.calls).toHaveLength(0);
  });

  it('a store failure is reported, not thrown', async () => {
    const { deps } = setup();
    deps.store.claim = async () => { throw new Error('db down'); };
    expect(await runGovEvent(approval(), deps)).toMatchObject({ outcome: 'failed' });
  });
});

describe('pure planners', () => {
  it('planNeedsOps drives the to-do to its desired state', () => {
    const t = needsTitle(2, 'X');
    expect(planNeedsOps(2, t, null)).toEqual(['create']);
    expect(planNeedsOps(0, t, null)).toEqual([]);
    expect(planNeedsOps(2, t, { title: t, completed: false })).toEqual([]);
    expect(planNeedsOps(2, t, { title: needsTitle(3, 'X'), completed: true })).toEqual(['retitle']);
    expect(planNeedsOps(0, needsTitle(0, 'X'), { title: t, completed: false })).toEqual(['retitle']);
    expect(planNeedsOps(0, needsTitle(0, 'X'), { title: needsTitle(0, 'X'), completed: false })).toEqual([]);
  });

  it('centralTime covers CST and CDT', () => {
    expect(centralTime('2026-12-08T15:40:00Z')).toBe('Dec 8, 9:40 AM CT');
    expect(centralTime('2026-07-01T15:40:00Z')).toBe('Jul 1, 10:40 AM CT');
    expect(centralTime('garbage')).toBe('an unknown time');
  });

  it('every event plan carries a unique marker key', () => {
    const plans = planGovEvent({ type: 'approval_recorded', projectId: P, contractTitle: TITLE, what: 'contract', approvalId: 'a',
      approverName: 'A', approverEmail: 'a@b.co', at: '2026-12-08T15:40:00Z' });
    expect(plans[0]).toMatchObject({ kind: 'comment', key: 'approval:contract:a', marker: `gov-evt:${P}:approval:contract:a` });
  });
});

describe('closing goes through the house gate', () => {
  it('a gate refusal posts the comment once, leaves the ticket open, fails the event, and a later fire closes it', async () => {
    const { bc, deps } = setup();
    bc.gate.refuse = 'rule 1: A to-do needs at least 2 visual PDFs to close; this one has 1.';
    const ev = { projectId: P, contractTitle: TITLE, type: 'result_recorded' as const, result: 'lost' as const, reason: 'Incumbent', at: '2026-12-08T21:30:00.000Z',
      finalBrief: { bytes: Buffer.from('%PDF-1.4 brief'), name: 'final.pdf' } };
    const first = await runGovEvent(ev, deps);
    expect(first.outcome).toBe('failed');
    expect(bc.comments).toHaveLength(1);
    expect(bc.todos.get('T1')!.completed).toBe(false);
    bc.gate.refuse = null;
    const again = await runGovEvent(ev, deps);
    expect(again.outcome).toBe('posted');
    expect(bc.comments).toHaveLength(1);
    expect(bc.todos.get('T1')!.completed).toBe(true);
  });
});

describe('GV3.4 result_recorded: two distinct PDFs, so the house gate closes the ticket', () => {
  /** The gate's rule 1, as the house gate applies it: at least two distinct PDFs on the ticket's comments. */
  function pdfGate(bc: ReturnType<typeof fakeBasecamp>) {
    const real = bc.client.closeTicketGated.bind(bc.client);
    bc.client.closeTicketGated = async (id) => {
      const names = new Set(bc.uploads.filter((n) => /\.pdf$/i.test(n)));
      if (names.size < 2) return { closed: false, refusal: `rule 1: A to-do needs at least 2 visual PDFs to close; this one has ${names.size}.` };
      return real(id);
    };
  }
  it('a contract passed BEFORE submission (no receipt, no package, no given Brief) closes cleanly', async () => {
    const { bc, deps, renders } = setup();
    pdfGate(bc);
    const r = await runGovEvent({ type: 'result_recorded', projectId: P, contractTitle: TITLE, result: 'pass', reason: 'Out of scope for us',
      at: '2026-12-08T21:30:00.000Z' }, deps);
    expect(r.outcome).toBe('posted');
    expect(bc.uploads).toEqual(['Texas-DIR-AI-Pilot-final-brief.pdf', 'Texas-DIR-AI-Pilot-result-summary.pdf']);
    expect(renders).toEqual(['final', 'result-pass']);
    expect(bc.comments).toHaveLength(1);
    expect(bc.comments[0].html).toContain('Attached: the final Brief and the result summary.');
    expect((bc.comments[0].html.match(/<bc-attachment/g) ?? []).length).toBe(2);
    expect(bc.todos.get('T1')!.completed).toBe(true);
  });
  it('a failed result summary render posts nothing and leaves the event retryable', async () => {
    const { bc, deps } = setup({ renderResultSummaryPdf: async () => { throw new Error('chrome down'); } });
    const r = await runGovEvent({ type: 'result_recorded', projectId: P, contractTitle: TITLE, result: 'lost', reason: 'Incumbent',
      at: '2026-12-08T21:30:00.000Z' }, deps);
    expect(r.outcome).toBe('failed');
    expect(bc.comments).toHaveLength(0);
    expect(bc.todos.get('T1')!.completed).toBe(false);
  });
});
