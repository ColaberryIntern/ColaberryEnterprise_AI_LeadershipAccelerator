/**
 * GV2.3 the approval chain for one contract: the pure rules (order, who, gold gate refusal, the card view) and the service
 * (record once, the real gold gate on step 3, Basecamp told once per NEW approval, an emit failure never undoes an approval).
 */
import { chainView, centralTime, decide, goldGateRefusal, missingBefore, nextStep, type ApprovalRecord, type ApprovalStep, type Approver } from '../govApprovals';
import { approveStep, getChain, goldGateGuard, recordGoldGiven, whoseTurnFor, type ApprovalDeps } from '../govApprovalsService';

const P = '11111111-2222-4333-8444-555555555555';
const ALI: Approver = { email: 'ali@colaberry.com', isDecider: true, isLead: false };
const SHARATH: Approver = { email: 'sharath@colaberry.com', isDecider: false, isLead: true };
const KES: Approver = { email: 'kes@colaberry.com', isDecider: false, isLead: false };
const rec = (step: ApprovalStep, by = 'ali@colaberry.com', at = '2026-12-08T15:40:00.000Z'): ApprovalRecord =>
  ({ id: 'a-' + step, projectId: P, step, approvedBy: by, approverName: by === 'ali@colaberry.com' ? 'Ali Muwwakkil' : 'Sharath', approvedAt: at });

describe('pure rules', () => {
  it('order: client email -> facts review -> gold gate -> submitted', () => {
    expect(nextStep([])).toBe('client_email');
    expect(nextStep([rec('client_email')])).toBe('facts_review');
    expect(nextStep([rec('client_email'), rec('facts_review', 'sharath@colaberry.com')])).toBe('gold_gate');
    expect(nextStep(['client_email', 'facts_review', 'gold_gate', 'submitted'].map((s) => rec(s as ApprovalStep)))).toBeNull();
    expect(missingBefore('gold_gate', [rec('client_email')])).toEqual(['facts_review']);
  });
  it('out of order is refused with what is missing first', () => {
    const d = decide('gold_gate', [rec('client_email')], ALI);
    expect(d).toMatchObject({ kind: 'out_of_order', missing: ['facts_review'] });
    expect((d as { message: string }).message).toContain('Facts review');
    expect(decide('submitted', [], ALI)).toMatchObject({ kind: 'out_of_order', missing: ['client_email', 'facts_review', 'gold_gate'] });
  });
  it('wrong approver: Sharath cannot give Ali\'s steps, Ali cannot give the facts review, Kes gives nothing', () => {
    expect(decide('client_email', [], SHARATH).kind).toBe('forbidden');
    expect(decide('facts_review', [rec('client_email')], ALI).kind).toBe('forbidden');
    for (const s of ['client_email', 'facts_review', 'gold_gate', 'submitted'] as ApprovalStep[]) expect(decide(s, [], KES).kind).toBe('forbidden');
  });
  it('wrong approver is answered before order and before "already"', () => {
    expect(decide('gold_gate', [], SHARATH).kind).toBe('forbidden');
    expect(decide('client_email', [rec('client_email')], SHARATH).kind).toBe('forbidden');
  });
  it('approving twice returns the same record', () => {
    const r = rec('client_email');
    expect(decide('client_email', [r], ALI)).toEqual({ kind: 'already', record: r });
  });
  it('the gold gate is refused before Sharath\'s facts review (409), and for anyone but Ali (403)', () => {
    expect(goldGateRefusal([rec('client_email')], ALI)).toMatchObject({ status: 409, error_class: 'FactsReviewMissing' });
    expect(goldGateRefusal([], ALI)).toMatchObject({ status: 409 });
    expect(goldGateRefusal([rec('client_email'), rec('facts_review')], SHARATH)).toMatchObject({ status: 403 });
    expect(goldGateRefusal([rec('client_email'), rec('facts_review', 'sharath@colaberry.com')], ALI)).toBeNull();
  });
  it('the card view: who and when in Central, and Approve only for the person whose turn it is', () => {
    const recs = [rec('client_email')];
    const ali = chainView(recs, ALI), sharath = chainView(recs, SHARATH), kes = chainView(recs, KES);
    expect(ali.map((s) => s.state)).toEqual(['done', 'turn', 'waiting', 'waiting']);
    expect(ali[0]).toMatchObject({ approverName: 'Ali Muwwakkil', approvedAtCt: 'Dec 8, 9:40 AM CT', canApprove: false });
    expect(ali.some((s) => s.canApprove)).toBe(false); // Sharath's turn
    expect(sharath.map((s) => s.canApprove)).toEqual([false, true, false, false]);
    expect(kes.some((s) => s.canApprove)).toBe(false);
    expect(chainView([], ALI)[0].canApprove).toBe(true); // empty: the client email is first, Ali's
    expect(chainView(['client_email', 'facts_review', 'gold_gate', 'submitted'].map((s) => rec(s as ApprovalStep)), ALI).every((s) => s.state === 'done' && !s.canApprove)).toBe(true);
  });
  it('Central time handles daylight time and bad input', () => {
    expect(centralTime('2026-07-01T14:05:00Z')).toBe('Jul 1, 9:05 AM CT');
    expect(centralTime('nope')).toBe('');
  });
});

/** In-memory deps with the real store's idempotency (one row per contract and step). */
function fakeDeps(over: Partial<ApprovalDeps> = {}) {
  const rows: ApprovalRecord[] = [];
  const emitted: any[] = [];
  const deps: ApprovalDeps = {
    title: async (p) => (p === P ? 'City of Herriman ERP' : null),
    list: async (p) => rows.filter((r) => r.projectId === p),
    record: async (p, step, by, name) => {
      const hit = rows.find((r) => r.projectId === p && r.step === step);
      if (hit) return { record: hit, created: false };
      const r = { id: 'appr-' + (rows.length + 1), projectId: p, step, approvedBy: by, approverName: name, approvedAt: '2026-12-08T15:40:00.000Z' };
      rows.push(r); return { record: r, created: true };
    },
    deciders: async () => ['ali@colaberry.com'],
    leads: async () => new Set(['sharath@colaberry.com']),
    giveGold: jest.fn(async () => ({ approved: ['technical', 'cost'], skipped: [] })),
    emit: jest.fn(async (_e: unknown) => ({ outcome: 'posted' })),
    ...over,
  };
  return { deps, rows, emitted };
}
const flush = () => new Promise((r) => setImmediate(r));
const aliV = { email: 'ali@colaberry.com', name: 'Ali Muwwakkil' }, sharathV = { email: 'Sharath@colaberry.com', name: 'Sharath' };

let logSpy: jest.SpyInstance;
beforeEach(() => { logSpy = jest.spyOn(console, 'log').mockImplementation(() => undefined); });
afterEach(() => logSpy.mockRestore());

describe('service', () => {
  it('the whole chain in order, each recorded once with who and when, Basecamp told once each', async () => {
    const { deps, rows } = fakeDeps();
    expect((await approveStep(P, 'client_email', aliV, null, deps)).status).toBe(201);
    const f = await approveStep(P, 'facts_review', sharathV, null, deps);
    expect(f.status).toBe(201);
    expect((f.body.record as any)).toMatchObject({ approvedBy: 'sharath@colaberry.com', approverName: 'Sharath', approvedAtCt: 'Dec 8, 9:40 AM CT' });
    expect((await approveStep(P, 'gold_gate', aliV, null, deps)).status).toBe(201);
    expect(deps.giveGold).toHaveBeenCalledWith(P, 'ali@colaberry.com', false);
    await flush();
    expect(rows.map((r) => r.step)).toEqual(['client_email', 'facts_review', 'gold_gate']);
    const events = (deps.emit as jest.Mock).mock.calls.map((c) => c[0]);
    expect(events.map((e) => e.what)).toEqual(['client_email', 'facts_review', 'gold_gate']);
    expect(events[1]).toEqual({ type: 'approval_recorded', projectId: P, contractTitle: 'City of Herriman ERP', what: 'facts_review',
      approvalId: 'appr-2', approverName: 'Sharath', approverEmail: 'sharath@colaberry.com', at: '2026-12-08T15:40:00.000Z' });
  });

  it('approving twice: 200 with the same record, nothing written, Basecamp NOT told again', async () => {
    const { deps, rows } = fakeDeps();
    const a = await approveStep(P, 'client_email', aliV, null, deps);
    const b = await approveStep(P, 'client_email', aliV, null, deps);
    await flush();
    expect(a.status).toBe(201); expect(b.status).toBe(200);
    expect(b.body.already).toBe(true); expect(b.body.record).toEqual(a.body.record);
    expect(rows).toHaveLength(1);
    expect(deps.emit).toHaveBeenCalledTimes(1);
  });

  it('wrong approver 403 and out of order 409: nothing recorded, nothing emitted', async () => {
    const { deps, rows } = fakeDeps();
    expect((await approveStep(P, 'client_email', sharathV, null, deps))).toMatchObject({ status: 403, body: { error_class: 'NotYourApproval' } });
    expect((await approveStep(P, 'client_email', { email: 'kes@colaberry.com' }, null, deps)).status).toBe(403);
    expect((await approveStep(P, 'facts_review', sharathV, null, deps))).toMatchObject({ status: 409, body: { error_class: 'OutOfOrder', missing: ['client_email'] } });
    await flush();
    expect(rows).toHaveLength(0); expect(deps.emit).not.toHaveBeenCalled();
  });

  it('the gold gate is blocked before Sharath\'s review: 409, and the package gold gate is never given', async () => {
    const { deps } = fakeDeps();
    await approveStep(P, 'client_email', aliV, null, deps);
    const g = await approveStep(P, 'gold_gate', aliV, null, deps);
    expect(g.status).toBe(409); expect(g.body.missing).toEqual(['facts_review']);
    expect(deps.giveGold).not.toHaveBeenCalled();
    expect(await goldGateGuard(P, 'ali@colaberry.com', deps)).toMatchObject({ status: 409, body: { error_class: 'FactsReviewMissing' } });
    await approveStep(P, 'facts_review', sharathV, null, deps);
    expect(await goldGateGuard(P, 'ali@colaberry.com', deps)).toBeNull();
    expect(await goldGateGuard(P, 'sharath@colaberry.com', deps)).toMatchObject({ status: 403 });
  });

  it('the package gold gate not passing for every document: 409 GoldNotPassed, nothing recorded or emitted', async () => {
    const { deps, rows } = fakeDeps({ giveGold: jest.fn(async () => ({ approved: ['technical'], skipped: [{ docKey: 'cost', reason: 'checks_not_met' }] })) });
    await approveStep(P, 'client_email', aliV, null, deps); await approveStep(P, 'facts_review', sharathV, null, deps);
    const g = await approveStep(P, 'gold_gate', aliV, null, deps);
    expect(g).toMatchObject({ status: 409, body: { error_class: 'GoldNotPassed' } });
    expect(String(g.body.error)).toContain('cost: checks not met');
    const none = fakeDeps({ giveGold: jest.fn(async () => ({ approved: [], skipped: [] })) });
    await approveStep(P, 'client_email', aliV, null, none.deps); await approveStep(P, 'facts_review', sharathV, null, none.deps);
    expect(String((await approveStep(P, 'gold_gate', aliV, null, none.deps)).body.error)).toContain('no package document');
    await flush();
    expect(rows.map((r) => r.step)).toEqual(['client_email', 'facts_review']);
    expect((deps.emit as jest.Mock).mock.calls.map((c) => c[0].what)).toEqual(['client_email', 'facts_review']);
  });

  it('an emit failure (rejection or a failed outcome) never undoes the approval; it is logged with its error class', async () => {
    const { deps, rows } = fakeDeps({ emit: jest.fn(async () => { throw Object.assign(new Error('Basecamp down'), { name: 'UpstreamUnavailable' }); }) });
    const a = await approveStep(P, 'client_email', aliV, null, deps);
    await flush();
    expect(a.status).toBe(201); expect(rows).toHaveLength(1);
    expect(logSpy.mock.calls.some((c) => /gov_approval_basecamp_failed.*UpstreamUnavailable/.test(String(c[0])))).toBe(true);
    const sync = fakeDeps({ emit: jest.fn(() => { throw new TypeError('boom'); }) as any });
    expect((await approveStep(P, 'client_email', aliV, null, sync.deps)).status).toBe(201);
    const failed = fakeDeps({ emit: jest.fn(async () => ({ outcome: 'failed', errorClass: 'TimeoutError', message: 't' })) });
    expect((await approveStep(P, 'client_email', aliV, null, failed.deps)).status).toBe(201);
    await flush();
    expect(logSpy.mock.calls.some((c) => /gov_approval_basecamp_failed.*TimeoutError/.test(String(c[0])))).toBe(true);
  });

  it('submitted: with the PDFs the submitted event fires; without them it waits (logged); a repeat with PDFs is the retry', async () => {
    const pdf = { bytes: Buffer.from('%PDF-1.4 x') };
    const { deps } = fakeDeps();
    for (const [s, v] of [['client_email', aliV], ['facts_review', sharathV], ['gold_gate', aliV]] as const) await approveStep(P, s, v, null, deps);
    (deps.emit as jest.Mock).mockClear();
    const s1 = await approveStep(P, 'submitted', aliV, null, deps);
    expect(s1).toMatchObject({ status: 201, body: { basecamp: 'waiting_for_pdfs' } });
    expect((await approveStep(P, 'submitted', aliV, null, deps)).body.basecamp).toBe('repeat');
    await flush();
    expect(deps.emit).not.toHaveBeenCalled();
    const s2 = await approveStep(P, 'submitted', aliV, { receipt: pdf, packageSummary: pdf }, deps);
    await flush();
    expect(s2).toMatchObject({ status: 200, body: { already: true, basecamp: 'emitted' } });
    expect((deps.emit as jest.Mock).mock.calls[0][0]).toMatchObject({ type: 'submitted', projectId: P, receipt: pdf, packageSummary: pdf, at: '2026-12-08T15:40:00.000Z' });
  });

  it('getChain: 404 for an unknown contract; the viewer\'s Approve only on their turn', async () => {
    const { deps } = fakeDeps();
    expect((await getChain('99999999-2222-4333-8444-555555555555', aliV, deps)).status).toBe(404);
    expect((await approveStep('99999999-2222-4333-8444-555555555555', 'client_email', aliV, null, deps)).status).toBe(404);
    const c = await getChain(P, sharathV, deps);
    expect(c.status).toBe(200);
    expect((c.body.steps as any[]).map((s) => s.canApprove)).toEqual([false, false, false, false]);
  });

  it('recordGoldGiven (the admin gold route): records step 3 once, emits once, and a store failure is logged, never thrown', async () => {
    const { deps, rows } = fakeDeps();
    await recordGoldGiven(P, 'ali@colaberry.com', 'ali@colaberry.com', deps);
    await recordGoldGiven(P, 'ali@colaberry.com', 'ali@colaberry.com', deps);
    await flush();
    expect(rows.map((r) => r.step)).toEqual(['gold_gate']);
    expect(deps.emit).toHaveBeenCalledTimes(1);
    const broken = fakeDeps({ record: async () => { throw Object.assign(new Error('db'), { name: 'SequelizeConnectionError' }); } });
    await expect(recordGoldGiven(P, 'ali@colaberry.com', 'x', broken.deps)).resolves.toBeUndefined();
    expect(logSpy.mock.calls.some((c) => /gov_gold_gate_record_failed.*SequelizeConnectionError/.test(String(c[0])))).toBe(true);
  });

  it('a store failure on approve propagates (the route answers 500), never a silent pass', async () => {
    const { deps } = fakeDeps({ list: async () => { throw new Error('db down'); } });
    await expect(approveStep(P, 'client_email', aliV, null, deps)).rejects.toThrow('db down');
    await expect(goldGateGuard(P, 'ali@colaberry.com', deps)).rejects.toThrow('db down');
  });
});

describe('whoseTurnFor (the Brief reads it)', () => {
  const deps = (steps: ApprovalStep[]) => ({ list: async () => steps.map((s) => rec(s)) });
  it('null before the facts review: the work tabs and needs decide', async () => {
    expect(await whoseTurnFor(P, deps([]))).toBeNull();
    expect(await whoseTurnFor(P, deps(['client_email']))).toBeNull();
  });
  it('Ali after the facts review, Ali after the gold gate, Sharath after submitted', async () => {
    expect(await whoseTurnFor(P, deps(['client_email', 'facts_review']))).toEqual({ who: 'ali', what: 'Give the gold gate' });
    expect((await whoseTurnFor(P, deps(['client_email', 'facts_review', 'gold_gate'])))?.who).toBe('ali');
    expect((await whoseTurnFor(P, deps(['client_email', 'facts_review', 'gold_gate', 'submitted'])))?.who).toBe('sharath');
  });
  it('a store failure propagates (the Brief logs it and shows the derived turn)', async () => {
    await expect(whoseTurnFor(P, { list: async () => { throw new Error('db down'); } })).rejects.toThrow('db down');
  });
});
