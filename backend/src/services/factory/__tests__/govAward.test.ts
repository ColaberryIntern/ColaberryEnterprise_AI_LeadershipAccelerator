/**
 * GV3.4 govAward: the pure rules, and the award flow end to end over an in-memory store, GV3.3's real retry policy and
 * ledger semantics, and an in-memory Basecamp. Won, lost, pass, a second different result, Won without approval (no
 * delivery), duplicate approval (one list), a non-decider, Basecamp 429 then 500 then success (one list), retries exhausted
 * then the same approve (one list), a create that landed but timed out (adopted), no ticket, and the comment failing.
 */
import { allowedNext, approvalNote, canApproveAward, canRecordResult, decideMove, decideRecord, deliveryListDescription, deliveryListMarker,
  deliveryListName, nextStep, RecordResultBody, type ApprovalRecord, type GovResult, type ResultRecord } from '../govAward';
import { approveAward, awardStatus, recordResult, RESULT_CLOSE_FAILED, RESULT_NO_TICKET, type AwardDeps } from '../govAwardService';
import { ensureDeliveryList, type DeliveryListDeps } from '../govAwardDeliveryList';
import { GovBcError, type BcList, type GovBcListOps } from '../govBasecampClient';
import { withRetry } from '../govBasecampRunner';
import type { ApproveOutcome, GovAwardStore } from '../govAwardStore';
import type { ClaimResult, GovBcEventStore } from '../govBasecampStore';

const P = '11111111-2222-4333-8444-555555555555';
const TITLE = 'Texas DIR AI Pilot';
const ALI = 'ali@colaberry.com';

function memAwardStore(status = 'discovery') {
  const project = { id: P, name: TITLE, status };
  let result: ResultRecord | null = null;
  let approval: ApprovalRecord | null = null;
  let seq = 0;
  const moves: string[] = [];
  const store: GovAwardStore = {
    async project(p) { return p === P ? { ...project } : null; },
    async result() { return result; },
    async insertResult({ result: r, reason, by }) {
      if (result) return { record: result, created: false };
      result = { id: `r${++seq}`, projectId: P, result: r, reason, recordedBy: by, recordedAt: '2026-12-08T15:40:00.000Z' };
      return { record: result, created: true };
    },
    async approval() { return approval; },
    async approve(p, by): Promise<ApproveOutcome> {
      if (p !== P) return { kind: 'not_found' };
      if (result?.result !== 'won') return { kind: 'not_won', result: result?.result ?? null };
      if (approval) return { kind: 'approved', approval, created: false, statusTo: project.status };
      const m = decideMove(project.status);
      if (m === 'refuse') return { kind: 'refused', status: project.status };
      approval = { id: `a${++seq}`, projectId: P, approvedBy: by, approvedAt: '2026-12-09T16:00:00.000Z', statusFrom: project.status, listId: null, listUrl: null };
      if (m === 'move') { moves.push(`${project.status}->building`); project.status = 'building'; }
      return { kind: 'approved', approval, created: true, statusTo: 'building' };
    },
    async setList(_p, listId, listUrl) { if (approval) approval = { ...approval, listId, listUrl }; },
  };
  return { store, project, moves, get result() { return result; }, get approval() { return approval; } };
}

function memLedger(): GovBcEventStore {
  const rows = new Map<string, { status: string; bcId: string | null }>();
  const k = (p: string, key: string): string => `${p}|${key}`;
  return {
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

/** Basecamp lists in one project. `fail` queues errors per call; `landThenFail` makes a create that lands and then errors. */
function fakeBasecamp() {
  const lists: { id: string; name: string; description: string; url: string }[] = [];
  const failures: Record<string, Error[]> = { findListWithMarker: [], createList: [] };
  let landThenFail: Error | null = null;
  const calls: string[] = [];
  const client: GovBcListOps = {
    async findListWithMarker(marker) {
      calls.push('find');
      const e = failures.findListWithMarker.shift(); if (e) throw e;
      const l = lists.find((x) => x.description.includes(marker));
      return l ? { id: l.id, url: l.url } : null;
    },
    async createList(name, description): Promise<BcList> {
      calls.push('create');
      const e = failures.createList.shift(); if (e) throw e;
      const id = String(9000 + lists.length);
      const l = { id, name, description, url: `https://3.basecamp.com/3945211/buckets/24865175/todolists/${id}` };
      lists.push(l);
      if (landThenFail) { const err = landThenFail; landThenFail = null; throw err; }
      return { id: l.id, url: l.url };
    },
  };
  return { client, lists, calls, failures, landThenFail: (e: Error) => { landThenFail = e; } };
}

function rig(opts: { status?: string; ticket?: boolean; emitOutcome?: 'posted' | 'failed' } = {}) {
  const award = memAwardStore(opts.status);
  const bc = fakeBasecamp();
  const ledger = memLedger();
  const sleeps: number[] = [];
  const emitted: any[] = [];
  const listDeps: DeliveryListDeps = {
    ticket: async () => (opts.ticket === false ? null : { todoId: 'T1', listId: 'L1', bucket: '24865175' }),
    client: () => bc.client,
    store: ledger,
    withRetry: (fn) => withRetry(fn, async (ms) => { sleeps.push(ms); }),
    emit: async (ev) => { emitted.push(ev); return { outcome: opts.emitOutcome ?? 'posted', writes: 1, ...(opts.emitOutcome === 'failed' ? { errorClass: 'UpstreamUnavailable' } : {}) }; },
    saveList: (p, id, url) => award.store.setList(p, id, url),
  };
  const deps: AwardDeps = { store: award.store, deliveryList: (i) => ensureDeliveryList(i, listDeps) };
  return { award, bc, ledger, sleeps, emitted, deps, listDeps };
}

let logSpy: jest.SpyInstance, warnSpy: jest.SpyInstance;
beforeEach(() => { logSpy = jest.spyOn(console, 'log').mockImplementation(() => undefined); warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => undefined); });
afterEach(() => { logSpy.mockRestore(); warnSpy.mockRestore(); });

describe('pure rules', () => {
  const rec = (result: GovResult): ResultRecord => ({ id: 'r', projectId: P, result, reason: null, recordedBy: ALI, recordedAt: '2026-12-08T15:40:00.000Z' });
  it('result -> the allowed next step', () => {
    expect(allowedNext('won')).toBe('ali_approves');
    expect(allowedNext('lost')).toBe('closed');
    expect(allowedNext('pass')).toBe('closed');
  });
  it('reason is required for lost and pass, optional for won; unknown fields and results refused', () => {
    expect(RecordResultBody.safeParse({ result: 'won' }).success).toBe(true);
    expect(RecordResultBody.safeParse({ result: 'lost' }).success).toBe(false);
    expect(RecordResultBody.safeParse({ result: 'pass', reason: '   ' }).success).toBe(false);
    expect(RecordResultBody.safeParse({ result: 'pass', reason: 'Out of scope' }).success).toBe(true);
    expect(RecordResultBody.safeParse({ result: 'no_award', reason: 'x' }).success).toBe(false);
    expect(RecordResultBody.safeParse({ result: 'won', amount: 5 }).success).toBe(false);
    expect(RecordResultBody.safeParse({ result: 'lost', reason: 'x'.repeat(1001) }).success).toBe(false);
  });
  it('a result is recorded once: same -> same record, different -> conflict', () => {
    expect(decideRecord(null, 'won')).toEqual({ kind: 'create' });
    expect(decideRecord(rec('won'), 'won').kind).toBe('same');
    expect(decideRecord(rec('won'), 'lost').kind).toBe('conflict');
  });
  it('approval moves only a pre-build project, never backwards', () => {
    for (const s of ['discovery', 'contracting', 'architecture', 'design']) expect(decideMove(s)).toBe('move');
    expect(decideMove('building')).toBe('already');
    for (const s of ['review', 'operating', 'closed', '', 'weird']) expect(decideMove(s)).toBe('refuse');
  });
  it('the next step', () => {
    const appr: ApprovalRecord = { id: 'a', projectId: P, approvedBy: ALI, approvedAt: 'x', statusFrom: 'discovery', listId: null, listUrl: null };
    expect(nextStep(null, null)).toBe('record_result');
    expect(nextStep(rec('won'), null)).toBe('ali_approves');
    expect(nextStep(rec('won'), appr)).toBe('create_delivery_list');
    expect(nextStep(rec('won'), { ...appr, listId: '1' })).toBe('delivery_build');
    expect(nextStep(rec('lost'), null)).toBe('closed');
  });
  it('who records and who approves', () => {
    expect(canRecordResult({ email: 'ALI@colaberry.com', assigned: false }, [ALI], 'sharath@colaberry.com')).toBe(true);
    expect(canRecordResult({ email: 'sharath@colaberry.com', assigned: false }, [ALI], 'sharath@colaberry.com')).toBe(true);
    expect(canRecordResult({ email: 'omolola@gmail.com', assigned: true }, [ALI], 'sharath@colaberry.com')).toBe(true);
    expect(canRecordResult({ email: 'kes@colaberry.com', assigned: false }, [ALI], 'sharath@colaberry.com')).toBe(false);
    expect(canRecordResult({ email: '', assigned: true }, [ALI], 'sharath@colaberry.com')).toBe(false);
    expect(canApproveAward(ALI, [ALI])).toBe(true);
    expect(canApproveAward('sharath@colaberry.com', [ALI])).toBe(false);
    expect(canApproveAward('kes@colaberry.com', [ALI])).toBe(false);
  });
  it('the list: name kept short, marker in the description, title escaped; the note carries the link', () => {
    expect(deliveryListName(TITLE)).toBe(`Delivery: ${TITLE}`);
    expect(deliveryListName('x'.repeat(300)).length).toBeLessThanOrEqual(130);
    expect(deliveryListDescription('<b>A&B</b>', P)).toContain('&lt;b&gt;A&amp;B&lt;/b&gt;');
    expect(deliveryListDescription(TITLE, P)).toContain(deliveryListMarker(P));
    expect(approvalNote('https://3.basecamp.com/x')).toBe('Delivery build list: https://3.basecamp.com/x');
  });
});

describe('recording a result', () => {
  it('won: recorded (201), asks Ali to approve, the project does NOT move and no list opens', async () => {
    const r = rig();
    const out = await recordResult(P, { result: 'won' }, 'omolola@gmail.com', r.deps);
    expect(out.status).toBe(201);
    expect(out.body).toMatchObject({ created: true, next: 'ali_approves', ticket: 'open', note: null });
    expect(r.award.project.status).toBe('discovery');
    expect(r.bc.calls).toEqual([]);
    expect((await awardStatus(P, r.deps))!.next).toBe('ali_approves');
  });
  it('lost: recorded with its reason; without a close dep the ticket is left open (no Basecamp write)', async () => {
    const r = rig();
    const out = await recordResult(P, { result: 'lost', reason: 'Awarded to the incumbent' }, 'sharath@colaberry.com', r.deps);
    expect(out.status).toBe(201);
    expect(out.body).toMatchObject({ next: 'closed', ticket: 'open', note: null, result: { result: 'lost', reason: 'Awarded to the incumbent' } });
    expect(r.bc.calls).toEqual([]); expect(r.emitted).toEqual([]);
  });
  it('lost / pass close the gov ticket through result_recorded; a repeat retries; won never closes', async () => {
    const calls: unknown[] = [];
    const outcomes = ['failed', 'posted'];
    const r = rig();
    const deps: AwardDeps = { ...r.deps, closeTicket: async (i) => { calls.push(i); return { outcome: outcomes.shift() ?? 'already', errorClass: 'UpstreamUnavailable' }; } };
    const first = await recordResult(P, { result: 'lost', reason: 'Awarded to the incumbent' }, ALI, deps);
    expect(first.body).toMatchObject({ ticket: 'close_failed', note: RESULT_CLOSE_FAILED });
    const again = await recordResult(P, { result: 'lost', reason: 'Awarded to the incumbent' }, ALI, deps);
    expect(again.status).toBe(200); expect(again.body).toMatchObject({ created: false, ticket: 'closed', note: null });
    expect(calls).toHaveLength(2);
    expect(calls[0]).toMatchObject({ projectId: P, result: 'lost', reason: 'Awarded to the incumbent' });
    const w = rig();
    const wonCalls: unknown[] = [];
    await recordResult(P, { result: 'won' }, ALI, { ...w.deps, closeTicket: async (i) => { wonCalls.push(i); return { outcome: 'posted' }; } });
    expect(wonCalls).toEqual([]);
  });
  it('a close that throws or finds no ticket never undoes the recorded result', async () => {
    const r = rig();
    const boom = await recordResult(P, { result: 'pass', reason: 'No award this cycle' }, ALI, { ...r.deps, closeTicket: async () => { throw new Error('bc down'); } });
    expect(boom.status).toBe(201); expect(boom.body).toMatchObject({ ticket: 'close_failed', result: { result: 'pass' } });
    const n = rig();
    const none = await recordResult(P, { result: 'pass', reason: 'No award this cycle' }, ALI, { ...n.deps, closeTicket: async () => ({ outcome: 'no_ticket' }) });
    expect(none.body).toMatchObject({ ticket: 'open', note: RESULT_NO_TICKET });
  });
  it('pass: recorded with its reason, closed', async () => {
    const r = rig();
    const out = await recordResult(P, { result: 'pass', reason: 'No award this cycle' }, ALI, r.deps);
    expect(out.status).toBe(201);
    expect(out.body).toMatchObject({ next: 'closed', result: { result: 'pass' } });
  });
  it('the same result again is 200 with the SAME record; a different one is 409 and changes nothing', async () => {
    const r = rig();
    const first = await recordResult(P, { result: 'won' }, ALI, r.deps);
    const again = await recordResult(P, { result: 'won' }, 'omolola@gmail.com', r.deps);
    expect(again.status).toBe(200);
    expect((again.body as any).result).toEqual((first.body as any).result);
    const other = await recordResult(P, { result: 'lost', reason: 'x' }, ALI, r.deps);
    expect(other.status).toBe(409);
    expect((other.body as any).error_class).toBe('ResultAlreadyRecorded');
    expect(r.award.result!.result).toBe('won');
  });
  it('404 when the contract is not a gov delivery project', async () => {
    const r = rig();
    expect((await recordResult('99999999-2222-4333-8444-555555555555', { result: 'won' }, ALI, r.deps)).status).toBe(404);
  });
});

describe('Ali approves the award', () => {
  it('Won without the approval does not start delivery; approval before won is 409 NotWon', async () => {
    const r = rig();
    const none = await approveAward(P, { email: ALI }, r.deps);
    expect(none.status).toBe(409); expect((none.body as any).error_class).toBe('NotWon');
    await recordResult(P, { result: 'lost', reason: 'x' }, ALI, r.deps);
    expect((await approveAward(P, { email: ALI }, r.deps)).status).toBe(409);
    expect(r.award.project.status).toBe('discovery');
    expect(r.bc.lists).toHaveLength(0);
  });
  it('approval: the SAME project moves to building, one list opens in the gov ticket\'s project, the ticket gets the link', async () => {
    const r = rig();
    await recordResult(P, { result: 'won' }, 'omolola@gmail.com', r.deps);
    const out = await approveAward(P, { email: ALI, name: 'Ali Muwwakkil' }, r.deps);
    expect(out.status).toBe(201);
    const b = out.body as any;
    expect(b).toMatchObject({ created: true, projectStatus: 'building', next: 'delivery_build', deliveryList: { state: 'created', comment: 'posted' } });
    expect(r.award.moves).toEqual(['discovery->building']);
    expect(r.bc.lists).toHaveLength(1);
    expect(r.bc.lists[0].name).toBe(`Delivery: ${TITLE}`);
    expect(r.emitted).toHaveLength(1);
    expect(r.emitted[0]).toMatchObject({ type: 'approval_recorded', what: 'contract', projectId: P, approvalId: r.award.approval!.id,
      approverName: 'Ali Muwwakkil', approverEmail: ALI, note: `Delivery build list: ${r.bc.lists[0].url}` });
    expect(r.award.approval!.listUrl).toBe(r.bc.lists[0].url);
  });
  it('approving twice creates ONE list, one approval, one move; the second is 200 with the same approval', async () => {
    const r = rig();
    await recordResult(P, { result: 'won' }, ALI, r.deps);
    const a = await approveAward(P, { email: ALI }, r.deps);
    const b = await approveAward(P, { email: ALI }, r.deps);
    expect(a.status).toBe(201); expect(b.status).toBe(200);
    expect((b.body as any).created).toBe(false);
    expect((b.body as any).approval).toEqual((a.body as any).approval);
    expect((b.body as any).deliveryList.state).toBe('already');
    expect(r.bc.lists).toHaveLength(1);
    expect(r.bc.calls.filter((c) => c === 'create')).toHaveLength(1);
    expect(r.award.moves).toHaveLength(1);
    // the comment is re-emitted with the SAME approvalId, so GV3.3's ledger posts it once
    expect(new Set(r.emitted.map((e) => e.approvalId)).size).toBe(1);
  });
  it('two approvals at once: one list', async () => {
    const r = rig();
    await recordResult(P, { result: 'won' }, ALI, r.deps);
    await Promise.all([approveAward(P, { email: ALI }, r.deps), approveAward(P, { email: ALI }, r.deps)]);
    await approveAward(P, { email: ALI }, r.deps);
    expect(r.bc.lists).toHaveLength(1);
  });
  it('a project already building stays building (no move); a project in review is refused and nothing is recorded', async () => {
    const r = rig({ status: 'building' });
    await recordResult(P, { result: 'won' }, ALI, r.deps);
    const out = await approveAward(P, { email: ALI }, r.deps);
    expect(out.status).toBe(201); expect(r.award.moves).toEqual([]); expect(r.award.project.status).toBe('building');
    const late = rig({ status: 'review' });
    await recordResult(P, { result: 'won' }, ALI, late.deps);
    const refused = await approveAward(P, { email: ALI }, late.deps);
    expect(refused.status).toBe(409); expect((refused.body as any).error_class).toBe('StatusNotMovable');
    expect(late.award.approval).toBeNull(); expect(late.bc.lists).toHaveLength(0);
  });
  it('Basecamp 429 then 500 then success: retried within the policy, exactly one list', async () => {
    const r = rig();
    r.bc.failures.createList.push(new GovBcError('rate', 429, 'RateLimitError', 2), new GovBcError('boom', 500, 'UpstreamUnavailable'));
    await recordResult(P, { result: 'won' }, ALI, r.deps);
    const out = await approveAward(P, { email: ALI }, r.deps);
    expect((out.body as any).deliveryList.state).toBe('created');
    expect(r.bc.lists).toHaveLength(1);
    expect(r.sleeps).toEqual([2000, 2000]); // Retry-After 2 s, then the 2nd backoff step
  });
  it('Basecamp down past the retries: the approval and the move stand, the list is reported failed; the same approve then opens ONE list', async () => {
    const r = rig();
    const e500 = () => new GovBcError('down', 500, 'UpstreamUnavailable');
    r.bc.failures.createList.push(new GovBcError('rate', 429, 'RateLimitError', 1), e500(), e500());
    await recordResult(P, { result: 'won' }, ALI, r.deps);
    const first = await approveAward(P, { email: ALI }, r.deps);
    expect(first.status).toBe(201);
    expect((first.body as any)).toMatchObject({ projectStatus: 'building', next: 'create_delivery_list',
      deliveryList: { state: 'failed', errorClass: 'UpstreamUnavailable' } });
    expect((first.body as any).deliveryList.message).toMatch(/approval is recorded.*Approve award again/);
    expect(r.award.approval).not.toBeNull(); expect(r.bc.lists).toHaveLength(0); expect(r.emitted).toHaveLength(0);
    expect((await awardStatus(P, r.deps))!.next).toBe('create_delivery_list');
    const retry = await approveAward(P, { email: ALI }, r.deps);
    expect(retry.status).toBe(200);
    expect((retry.body as any)).toMatchObject({ next: 'delivery_build', deliveryList: { state: 'created' } });
    await approveAward(P, { email: ALI }, r.deps);
    expect(r.bc.lists).toHaveLength(1);
    expect(r.award.moves).toHaveLength(1);
  });
  it('a create that landed but timed out is adopted on the next attempt, never duplicated', async () => {
    const r = rig();
    r.bc.landThenFail(new GovBcError('timed out', 0, 'TimeoutError'));
    await recordResult(P, { result: 'won' }, ALI, r.deps);
    const out = await approveAward(P, { email: ALI }, r.deps);
    expect((out.body as any).deliveryList.state).toBe('created');
    expect(r.bc.lists).toHaveLength(1);
  });
  it('a 403 from Basecamp is not retried and is reported', async () => {
    const r = rig();
    r.bc.failures.createList.push(new GovBcError('no', 403, 'AuthError'));
    await recordResult(P, { result: 'won' }, ALI, r.deps);
    const out = await approveAward(P, { email: ALI }, r.deps);
    expect((out.body as any).deliveryList).toMatchObject({ state: 'failed', errorClass: 'AuthError' });
    expect(r.sleeps).toEqual([]);
  });
  it('no gov ticket yet: the approval stands, the list is reported as no_ticket, nothing is written', async () => {
    const r = rig({ ticket: false });
    await recordResult(P, { result: 'won' }, ALI, r.deps);
    const out = await approveAward(P, { email: ALI }, r.deps);
    expect((out.body as any).deliveryList.state).toBe('no_ticket');
    expect(r.bc.calls).toEqual([]); expect(r.award.project.status).toBe('building');
  });
  it('the ticket comment failing is reported; the list is not opened again on retry', async () => {
    const r = rig({ emitOutcome: 'failed' });
    await recordResult(P, { result: 'won' }, ALI, r.deps);
    const out = await approveAward(P, { email: ALI }, r.deps);
    expect((out.body as any).deliveryList).toMatchObject({ state: 'created', comment: 'failed' });
    expect((out.body as any).deliveryList.commentError).toMatch(/did not post/);
    await approveAward(P, { email: ALI }, r.deps);
    expect(r.bc.lists).toHaveLength(1); expect(r.emitted).toHaveLength(2);
  });
  it('a list made by a run whose approval row never saved it is found through the ledger', async () => {
    const r = rig();
    await recordResult(P, { result: 'won' }, ALI, r.deps);
    await approveAward(P, { email: ALI }, r.deps);
    const lost = { ...r.award.approval!, listId: null, listUrl: null };
    const out = await ensureDeliveryList({ projectId: P, title: TITLE, approval: lost }, r.listDeps);
    expect(out.state).toBe('already');
    expect(r.bc.lists).toHaveLength(1);
  });
});
