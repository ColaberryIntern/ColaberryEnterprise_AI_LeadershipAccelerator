import { draftProposalWith, KEYS, type DraftDeps, type StoredDraft } from '../draftProposal';
import { draftProposal } from '../draftProposalIo';
import { draftComment } from '../draftProposalIo';
import type { Opportunity } from '../opportunityRepo';
import type { StoredTicket } from '../../board/ticketStore';
import { stepMarker } from '../marketplaceTicket';
import { grounding, modelJson, opportunity, GOOD_LETTER } from './draftProposalFixtures';

const BY = 'ali@colaberry.com';
const TICKET: StoredTicket = { id: 't1', subjectType: 'marketplace', subjectId: 'x', kind: 'upwork', bucket: '49814305', todoId: '501', listId: '900', url: 'u', createdBy: BY, createdAt: '2026-12-06' };

/** An in-memory world: the opportunity row, the event keys, the stored drafts, Basecamp posts, and a scripted model. */
function world(opts: { op?: Partial<Opportunity>; ticket?: StoredTicket | null; replies?: Array<string | Error>; g?: Parameters<typeof grounding>[0] } = {}) {
  let op = opportunity(opts.op);
  const keys = new Set<string>();
  const drafts: StoredDraft[] = [];
  const replies = [...(opts.replies ?? [modelJson()])];
  const log = { prompts: [] as string[], transitions: [] as string[], posts: [] as Array<{ todoId: string; version: number }>, flags: [] as string[], closes: [] as string[], releases: [] as string[] };
  const fail = { post: 0, close: 0 };
  const deps: DraftDeps = {
    opportunity: async () => op,
    ticket: async () => (opts.ticket === undefined ? TICKET : opts.ticket),
    grounding: async () => { const { job: _job, ...rest } = grounding(opts.g); return rest; },
    latest: async () => drafts[drafts.length - 1] ?? null,
    save: async (id, draft, checks, by) => { const d = { id: `d${drafts.length + 1}`, opportunityId: id, version: drafts.length + 1, draft, checks, createdBy: by, createdAt: new Date() }; drafts.push(d); return d; },
    model: async (p) => { log.prompts.push(p.user); const r = replies.shift(); if (r === undefined) throw new Error('no more replies'); if (r instanceof Error) throw r; return r; },
    transition: async (_id, to) => { log.transitions.push(to); op = { ...op, status: to }; },
    todos: async () => [{ id: 501, description: stepMarker(1) }, { id: 502, description: `<p>${stepMarker(2)}</p>` }],
    posted: async () => new Set(keys),
    claim: async (_t, k) => (keys.has(k) ? false : (keys.add(k), true)),
    release: async (_t, k) => { keys.delete(k); log.releases.push(k); },
    postDraft: async (todoId, d) => { if (fail.post > 0) { fail.post--; throw new Error('Basecamp 503'); } log.posts.push({ todoId, version: d.version }); },
    postAiFlag: async (todoId) => { log.flags.push(todoId); },
    close: async (todoId) => { if (fail.close > 0) { fail.close--; return { ok: false, rule: 'two_pdfs', message: 'no' } as never; } log.closes.push(todoId); return { ok: true, already: false }; },
  };
  return { deps, log, keys, drafts, fail, replies, get op() { return op; } };
}

let warn: jest.SpyInstance;
beforeEach(() => { warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined); });
afterEach(() => warn.mockRestore());

describe('happy path', () => {
  it('drafts once, stores v1, posts it on the Draft proposal to-do, closes that to-do through the gate, opened -> drafting -> draft_ready', async () => {
    const w = world();
    const out = await draftProposalWith(w.op.id, BY, {}, w.deps);
    expect(out.kind).toBe('drafted');
    if (out.kind !== 'drafted') return;
    expect(out.version).toBe(1);
    expect(out.draft.coverLetter).toBe(GOOD_LETTER);
    expect(out.pending).toEqual([]);
    expect(w.log.prompts).toHaveLength(1);
    expect(w.log.transitions).toEqual(['drafting', 'draft_ready']);
    expect(w.log.posts).toEqual([{ todoId: '502', version: 1 }]);
    expect(w.log.closes).toEqual(['502']);
    expect([...w.keys].sort()).toEqual([KEYS.draft(1), KEYS.close].sort());
  });
});

describe('failures', () => {
  it('model timeout: a clear error, nothing stored or posted, status back to opened', async () => {
    const timeout = Object.assign(new Error('Request timed out.'), { name: 'APIConnectionTimeoutError' });
    const w = world({ replies: [timeout] });
    const out = await draftProposalWith(w.op.id, BY, {}, w.deps);
    expect(out).toEqual({ kind: 'model_failed', message: expect.stringContaining('The AI took too long to answer') });
    expect(w.log.transitions).toEqual(['drafting', 'opened']);
    expect(w.drafts).toHaveLength(0);
    expect(w.log.posts).toHaveLength(0);
  });
  it('malformed JSON twice: model_failed, back to opened; malformed then good: drafted on the retry', async () => {
    const bad = world({ replies: ['{oops', 'still not json'] });
    expect((await draftProposalWith(bad.op.id, BY, {}, bad.deps)).kind).toBe('model_failed');
    expect(bad.log.transitions).toEqual(['drafting', 'opened']);
    const ok = world({ replies: ['{oops', modelJson()] });
    const out = await draftProposalWith(ok.op.id, BY, {}, ok.deps);
    expect(out.kind).toBe('drafted');
    expect(ok.log.prompts[1]).toContain('not valid JSON');
  });
  it('invented number: regenerated ONCE with the problem named, then returned with the sentence flagged', async () => {
    const invented = modelJson({ coverLetter: `${GOOD_LETTER} We have shipped 140 of these.` });
    const w = world({ replies: [invented, invented] });
    const out = await draftProposalWith(w.op.id, BY, {}, w.deps);
    expect(w.log.prompts).toHaveLength(2);
    expect(w.log.prompts[1]).toContain('YOUR LAST DRAFT WAS REJECTED');
    expect(w.log.prompts[1]).toContain('140');
    if (out.kind !== 'drafted') throw new Error(out.kind);
    expect(out.checks.regenerated).toBe(true);
    expect(out.draft.coverLetter).toContain('[CHECK: number not in our sources] We have shipped 140 of these.');
  });
  it('invented number fixed by the regeneration: the clean second draft is kept', async () => {
    const w = world({ replies: [modelJson({ coverLetter: `${GOOD_LETTER} We shipped 140.` }), modelJson()] });
    const out = await draftProposalWith(w.op.id, BY, {}, w.deps);
    if (out.kind !== 'drafted') throw new Error(out.kind);
    expect(out.draft.coverLetter).toBe(GOOD_LETTER);
    expect(out.checks).toMatchObject({ regenerated: true, inventedNumbers: [] });
  });
  it('a redraft that fails returns to draft_ready (the earlier draft still stands)', async () => {
    const w = world({ replies: [modelJson(), new Error('boom')] });
    await draftProposalWith(w.op.id, BY, {}, w.deps);
    const out = await draftProposalWith(w.op.id, BY, {}, w.deps);
    expect(out.kind).toBe('model_failed');
    expect(w.log.transitions).toEqual(['drafting', 'draft_ready', 'drafting', 'draft_ready']);
  });
  it('Basecamp post fails: the draft is kept, pending says so; the next press posts THAT version without redrafting', async () => {
    const w = world();
    w.fail.post = 1;
    const a = await draftProposalWith(w.op.id, BY, {}, w.deps);
    if (a.kind !== 'drafted') throw new Error(a.kind);
    expect(a.pending[0]).toMatch(/Post the draft on Basecamp/);
    expect(w.log.releases).toEqual([KEYS.draft(1)]);
    const b = await draftProposalWith(w.op.id, BY, {}, w.deps);
    expect(b).toMatchObject({ kind: 'drafted', version: 1, resumed: true, pending: [] });
    expect(w.log.prompts).toHaveLength(1);
    expect(w.log.posts).toEqual([{ todoId: '502', version: 1 }]);
  });
  it('the event-key store fails after the draft is saved: pending, not a thrown 500; the next press resumes', async () => {
    const w = world();
    const claim = w.deps.claim;
    w.deps.claim = async () => { throw new Error('db down'); };
    const a = await draftProposalWith(w.op.id, BY, {}, w.deps);
    expect(a).toMatchObject({ kind: 'drafted', version: 1, pending: [expect.stringMatching(/Post the draft on Basecamp/)] });
    w.deps.claim = claim;
    expect(await draftProposalWith(w.op.id, BY, {}, w.deps)).toMatchObject({ kind: 'drafted', version: 1, resumed: true, pending: [] });
    expect(w.log.prompts).toHaveLength(1);
  });
  it('the close gate refuses: the to-do stays open and pending says so; the claim is released', async () => {
    const w = world();
    w.fail.close = 1;
    const out = await draftProposalWith(w.op.id, BY, {}, w.deps);
    if (out.kind !== 'drafted') throw new Error(out.kind);
    expect(out.pending).toEqual(['Close the Draft proposal to-do (the two-PDF gate refused)']);
    expect(w.keys.has(KEYS.close)).toBe(false);
  });
});

describe('guards', () => {
  it('purged job text: "paste the job again", nothing drafted, status untouched', async () => {
    for (const op of [{ contentExpired: true, description: null }, { description: '   ' }]) {
      const w = world({ op });
      const out = await draftProposalWith(w.op.id, BY, {}, w.deps);
      expect(out).toEqual({ kind: 'content_purged', message: expect.stringContaining('Paste the job again from Upwork') });
      expect(w.log.prompts).toHaveLength(0);
      expect(w.log.transitions).toEqual([]);
    }
  });
  it('not opened yet, or past drafting: not_open; unknown id: not_found', async () => {
    expect((await draftProposalWith('x', BY, {}, world({ ticket: null }).deps)).kind).toBe('not_open');
    expect(await draftProposalWith('x', BY, {}, world({ op: { status: 'submitted' } }).deps)).toEqual({ kind: 'not_open', message: 'It is submitted; drafting is closed.' });
    const w = world(); w.deps.opportunity = async () => null;
    expect(await draftProposalWith('x', BY, {}, w.deps)).toEqual({ kind: 'not_found' });
  });
  it('a post that restricts AI: flagged on the Draft to-do ONCE, no model call, until a person overrides', async () => {
    const w = world({ op: { description: 'Build a policy chatbot. AI-generated proposals will be rejected.' } });
    expect((await draftProposalWith(w.op.id, BY, {}, w.deps)).kind).toBe('ai_restricted');
    expect((await draftProposalWith(w.op.id, BY, {}, w.deps)).kind).toBe('ai_restricted');
    expect(w.log.flags).toEqual(['502']);
    expect(w.log.prompts).toHaveLength(0);
    expect(w.log.transitions).toEqual([]);
    const out = await draftProposalWith(w.op.id, BY, { overrideAiRestriction: true }, w.deps);
    if (out.kind !== 'drafted') throw new Error(out.kind);
    expect(out.checks.aiRestriction).toEqual({ restricted: true, overriddenBy: BY });
  });
});

describe('boundaries', () => {
  it('no case studies and no screening questions still draft', async () => {
    const w = world({ g: { caseStudies: [] }, replies: [modelJson({ coverLetter: 'We would build it in 6 weeks at $6,000.', citations: [], screeningAnswers: [] })] });
    const out = await draftProposalWith(w.op.id, BY, {}, w.deps);
    if (out.kind !== 'drafted') throw new Error(out.kind);
    expect(out.draft.screeningAnswers).toEqual([]);
    expect(w.log.prompts[0]).toContain('(none: do not mention past projects or results)');
  });
});

describe('idempotency', () => {
  it('a redraft is a NEW version posted under its own key; the same version is never posted twice', async () => {
    const w = world({ replies: [modelJson(), modelJson()] });
    await draftProposalWith(w.op.id, BY, {}, w.deps);
    const b = await draftProposalWith(w.op.id, BY, {}, w.deps);
    expect(b).toMatchObject({ kind: 'drafted', version: 2, resumed: false });
    expect(w.log.posts).toEqual([{ todoId: '502', version: 1 }, { todoId: '502', version: 2 }]);
    expect(w.log.closes).toEqual(['502']);
  });
  it('a held draft:<v> key means no second post of that version', async () => {
    const w = world();
    w.keys.add(KEYS.draft(1));
    await draftProposalWith(w.op.id, BY, {}, w.deps);
    expect(w.log.posts).toEqual([]);
  });
  it('two presses at once share ONE run (one model call, one version)', async () => {
    const w = world();
    const [a, b] = await Promise.all([draftProposal(w.op.id, BY, {}, w.deps), draftProposal(w.op.id, BY, {}, w.deps)]);
    expect(a).toBe(b);
    expect(w.log.prompts).toHaveLength(1);
    expect(w.drafts).toHaveLength(1);
  });
});

describe('the Basecamp comment', () => {
  it('says the draft is ready in SYNAPSE, with flags, and carries neither the draft text nor job text', async () => {
    const w = world();
    const out = await draftProposalWith(w.op.id, BY, {}, w.deps);
    if (out.kind !== 'drafted') throw new Error(out.kind);
    const html = draftComment(w.drafts[0], w.op, ['sg1', 'sg2']);
    expect(html).toContain('Draft proposal v1 ready in SYNAPSE');
    expect(html).toContain('press Copy');
    // Option A (Ali, 2026-12-06): a draft can echo the post, so no sentence of the letter reaches Basecamp.
    for (const sentence of GOOD_LETTER.split('. ')) expect(html).not.toContain(sentence.slice(0, 30));
    expect(html).toContain('Not submitted');
    expect(html).toContain('<bc-attachment sgid="sg1">');
    expect(html).not.toContain('300 policy PDFs');
    expect(html).not.toContain(w.op.title);
  });
});
