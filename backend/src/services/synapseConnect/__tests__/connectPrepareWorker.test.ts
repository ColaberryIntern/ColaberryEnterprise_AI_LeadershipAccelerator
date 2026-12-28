jest.mock('../connectLog', () => ({ ...jest.requireActual('../connectLog'), logConnect: jest.fn() }));
jest.mock('../../openaiInstrumented', () => ({ getInstrumentedOpenAI: jest.fn(() => ({ chat: { completions: { create: jest.fn() } } })) }));

import { logConnect } from '../connectLog';
import { ORIGIN_LABEL, type Research } from '../contactResearch';
import {
  buildPrepared, cardPath, defaultPrepareDeps, MAX_PREPARE_ATTEMPTS, prepareOne, PrepareTimeout, RETRY_WAIT_MINUTES, runPrepareTick, STALE_CLAIM_MINUTES, type PrepareDeps,
} from '../connectPrepareWorker';
import { memoryPrepareStore } from './memoryPrepareStore';
import type { PrepareJob } from '../prepareStore';

const JOB: Omit<PrepareJob, 'card'> = {
  id: 'c0de0000-0000-4000-8000-000000000001', correlation_id: '7c0e0000-0000-4000-8000-000000000001', name: 'Jordan Reyes', title: 'Owner',
  company: 'Brightline Tile Co', email: 'jordan@brightline.example', phone: null, website: 'brightline.example', city: 'Plano', industry_id: 'construction',
  interests: ['training'], private_note: 'Loses money on change orders. Thinks their partner makes the final call.', source_name: 'the Plano Builders Breakfast',
};
const research = (over: Partial<Research> = {}): Research => ({
  statements: [{ text: 'Loses money on change orders', origin: 'told', label: ORIGIN_LABEL.told, page: null }],
  pages: [], website: 'Read 1 page of their website.', source: 'model', reason: null, ...over,
});

function world(opts: { research?: PrepareDeps['research']; tokens?: string[] } = {}) {
  const clock = { now: Date.parse('2027-02-18T15:00:00Z') };
  const mem = memoryPrepareStore(clock);
  const tokens = [...(opts.tokens ?? ['T'.repeat(22), 'U'.repeat(22), 'V'.repeat(22)])];
  const researchCalls: string[] = [];
  const deps: PrepareDeps = {
    store: mem.store,
    research: opts.research ?? (async (job) => { researchCalls.push(job.id); return research(); }),
    baseUrl: 'https://enterprise.colaberry.ai', now: () => new Date(clock.now), mint: () => tokens.shift() ?? 'Z'.repeat(22), runTimeoutMs: 1000,
  };
  const add = (status = 'confirmed', over: Partial<typeof JOB> = {}) => {
    const job = { ...JOB, ...over };
    mem.contacts.set(job.id, { job, status, attempts: 0, claimedAt: null, error: null });
    return job.id;
  };
  return { clock, mem, deps, add, researchCalls, minutes: (m: number) => { clock.now += m * 60_000; } };
}

beforeEach(() => { (logConnect as jest.Mock).mockClear(); });

describe('runPrepareTick: one claimed job per contact', () => {
  it('happy path: a requested contact is researched, rated, carded and drafted, then ready', async () => {
    const w = world(); const id = w.add();
    expect(await w.mem.store.request(id)).toBe('started');
    expect(await runPrepareTick(w.deps)).toEqual({ claimed: 1, ready: 1, retry: 0, failed: 0, lost: 0, exhausted: 0 });
    const c = w.mem.contacts.get(id)!;
    expect(c.status).toBe('ready');
    expect(c.card).toMatchObject({ token: 'T'.repeat(22), revision: 1, met_at: 'the Plano Builders Breakfast', subject: 'Jordan, three ideas for Brightline Tile Co' });
    expect(c.card!.body).toContain(`https://enterprise.colaberry.ai${cardPath('T'.repeat(22))}`);
    expect(c.card!.body).toContain('change orders');
    expect(JSON.stringify(c.card!.recipient)).not.toContain('final call');
    expect((c.fit as { role: string }).role).toBe('CEO, owner, president');
    expect(logConnect).toHaveBeenCalledWith(expect.objectContaining({ event: 'synapse_connect_prepare_done', correlationId: JOB.correlation_id, outcome: 'success' }));
  });

  it('an empty queue: one claim attempt, then the tick stops (no polling loop)', async () => {
    const w = world();
    const claim = jest.spyOn(w.mem.store, 'claimNext');
    expect(await runPrepareTick(w.deps)).toEqual({ claimed: 0, ready: 0, retry: 0, failed: 0, lost: 0, exhausted: 0 });
    expect(claim).toHaveBeenCalledTimes(1);
  });

  it('Prepare twice runs once: the second request changes nothing and one tick researches once', async () => {
    const w = world(); const id = w.add();
    expect(await w.mem.store.request(id)).toBe('started');
    expect(await w.mem.store.request(id)).toBe('already');
    await runPrepareTick(w.deps);
    await runPrepareTick(w.deps);
    expect(w.researchCalls).toEqual([id]);
  });

  it('claim race: two workers on the same tick each take a different contact, never the same one', async () => {
    const w = world(); const a = w.add(); const b = w.add('confirmed', { id: 'c0de0000-0000-4000-8000-000000000002', correlation_id: '7c0e0000-0000-4000-8000-000000000002' });
    await w.mem.store.request(a); await w.mem.store.request(b);
    const [r1, r2] = await Promise.all([runPrepareTick(w.deps, 1), runPrepareTick(w.deps, 1)]);
    expect(r1.ready + r2.ready).toBe(2);
    expect([...w.researchCalls].sort()).toEqual([a, b].sort());
    expect(w.mem.saves.sort()).toEqual([a, b].sort());
  });

  it('a crashed run is reclaimed after the stale window and finishes on attempt 2', async () => {
    const w = world(); const id = w.add();
    await w.mem.store.request(id);
    expect(await w.mem.store.claimNext(MAX_PREPARE_ATTEMPTS, STALE_CLAIM_MINUTES)).toEqual({ id, attempt: 1 }); // then the process dies
    expect((await runPrepareTick(w.deps)).claimed).toBe(0);
    w.minutes(STALE_CLAIM_MINUTES + 1);
    expect(await runPrepareTick(w.deps)).toMatchObject({ claimed: 1, ready: 1 });
    expect(w.mem.contacts.get(id)).toMatchObject({ status: 'ready', attempts: 2 });
  });

  it('three failures leave prepare_failed with the error class, and Retry (a new request) succeeds', async () => {
    let calls = 0;
    const w = world({ research: async () => { calls += 1; if (calls <= 3) throw Object.assign(new Error('upstream down'), { name: 'UpstreamUnavailable' }); return research(); } });
    const id = w.add();
    await w.mem.store.request(id);
    // One attempt per tick: a failed attempt waits RETRY_WAIT_MINUTES x attempts used (2, then 4 minutes).
    expect(await runPrepareTick(w.deps)).toMatchObject({ claimed: 1, retry: 1, failed: 0, ready: 0 });
    expect(await w.mem.store.state(id)).toEqual({ status: 'preparing', attempts: 1, error_class: 'UpstreamUnavailable', claimed: false });
    expect((await runPrepareTick(w.deps)).claimed).toBe(0);
    w.minutes(RETRY_WAIT_MINUTES - 1);
    expect((await runPrepareTick(w.deps)).claimed).toBe(0);
    w.minutes(2);
    expect(await runPrepareTick(w.deps)).toMatchObject({ claimed: 1, retry: 1, failed: 0 });
    w.minutes(2 * RETRY_WAIT_MINUTES - 1);
    expect((await runPrepareTick(w.deps)).claimed).toBe(0);
    w.minutes(2);
    expect(await runPrepareTick(w.deps)).toMatchObject({ claimed: 1, retry: 0, failed: 1, ready: 0 });
    expect(calls).toBe(3);
    expect(await w.mem.store.state(id)).toEqual({ status: 'prepare_failed', attempts: 3, error_class: 'UpstreamUnavailable', claimed: false });
    expect(logConnect).toHaveBeenLastCalledWith(expect.objectContaining({ event: 'synapse_connect_prepare_failed', errorClass: 'UpstreamUnavailable', context: expect.objectContaining({ next: 'failed', attempt: 3 }) }));
    expect((await runPrepareTick(w.deps)).claimed).toBe(0);
    expect(await w.mem.store.request(id)).toBe('started');
    expect(await runPrepareTick(w.deps)).toMatchObject({ claimed: 1, ready: 1 });
  });

  it('a third run that crashes is marked failed (StaleClaim) once its claim goes stale', async () => {
    const w = world(); const id = w.add();
    await w.mem.store.request(id);
    for (let i = 0; i < 3; i += 1) { await w.mem.store.claimNext(MAX_PREPARE_ATTEMPTS, STALE_CLAIM_MINUTES); w.minutes(STALE_CLAIM_MINUTES + 1); }
    expect(await runPrepareTick(w.deps)).toMatchObject({ exhausted: 1, claimed: 0 });
    expect(await w.mem.store.state(id)).toMatchObject({ status: 'prepare_failed', error_class: 'StaleClaim' });
  });

  it('a run that outlives its time limit fails with TimeoutError and releases the claim', async () => {
    const w = world({ research: () => new Promise<Research>(() => undefined) });
    w.deps.runTimeoutMs = 20;
    const id = w.add();
    await w.mem.store.request(id);
    expect(await runPrepareTick(w.deps, 1)).toMatchObject({ claimed: 1, retry: 1 });
    expect(await w.mem.store.state(id)).toEqual({ status: 'preparing', attempts: 1, error_class: 'TimeoutError', claimed: false });
    expect(new PrepareTimeout().errorClass).toBe('TimeoutError');
  });

  it('a run whose claim was taken over writes nothing (lost)', async () => {
    const w = world(); const id = w.add();
    await w.mem.store.request(id);
    const old = (await w.mem.store.claimNext(MAX_PREPARE_ATTEMPTS, STALE_CLAIM_MINUTES))!;
    w.minutes(STALE_CLAIM_MINUTES + 1);
    await w.mem.store.claimNext(MAX_PREPARE_ATTEMPTS, STALE_CLAIM_MINUTES);
    expect(await prepareOne(old, w.deps)).toBe('lost');
    expect(w.mem.saves).toEqual([]);
    expect(logConnect).toHaveBeenCalledWith(expect.objectContaining({ event: 'synapse_connect_prepare_claim_lost', outcome: 'failure' }));
  });

  it('a contact deleted mid-run fails with NotFound rather than throwing out of the tick', async () => {
    const w = world(); const id = w.add();
    await w.mem.store.request(id);
    const claim = (await w.mem.store.claimNext(MAX_PREPARE_ATTEMPTS, STALE_CLAIM_MINUTES))!;
    const load = w.deps.store.load;
    w.deps.store = { ...w.deps.store, load: async () => null };
    expect(await prepareOne(claim, w.deps)).toBe('retry');
    w.deps.store = { ...w.deps.store, load };
    expect(w.mem.contacts.get(id)!.error).toBe('NotFound');
  });

  it('a private-field leak on the card fails the run with ContractViolation (never saved)', async () => {
    const w = world({ research: async () => research() });
    const id = w.add('confirmed', { company: 'Thinks their partner makes the final call' });
    await w.mem.store.request(id);
    expect(await runPrepareTick(w.deps, 1)).toMatchObject({ retry: 1 });
    expect(w.mem.contacts.get(id)!.error).toBe('ContractViolation');
    expect(w.mem.saves).toEqual([]);
  });

  it('degraded research (daily cap) still prepares the contact, logged as partial', async () => {
    const w = world({ research: async () => research({ source: 'rules', reason: 'daily_cap', statements: [] }) });
    const id = w.add();
    await w.mem.store.request(id);
    expect(await runPrepareTick(w.deps)).toMatchObject({ ready: 1 });
    expect(logConnect).toHaveBeenCalledWith(expect.objectContaining({ event: 'synapse_connect_prepare_done', outcome: 'partial' }));
  });
});

describe('idempotent per contact and card revision', () => {
  it('re-preparing unchanged inputs keeps token and revision; a changed note bumps the revision, same token', async () => {
    const w = world(); const id = w.add();
    await w.mem.store.request(id); await runPrepareTick(w.deps);
    const first = w.mem.contacts.get(id)!.card!;
    await w.mem.store.request(id); await runPrepareTick(w.deps);
    expect(w.mem.contacts.get(id)!.card).toMatchObject({ token: first.token, revision: 1, content_hash: first.content_hash });
    w.mem.contacts.get(id)!.job.company = 'Brightline Tile and Stone';
    await w.mem.store.request(id); await runPrepareTick(w.deps);
    expect(w.mem.contacts.get(id)!.card).toMatchObject({ token: first.token, revision: 2 });
  });

  it('a lapsed card gets a new token and link', async () => {
    const w = world(); const id = w.add();
    await w.mem.store.request(id); await runPrepareTick(w.deps);
    w.minutes(91 * 24 * 60);
    await w.mem.store.request(id); await runPrepareTick(w.deps);
    const card = w.mem.contacts.get(id)!.card!;
    expect(card.token).toBe('U'.repeat(22));
    expect(card.body).toContain(cardPath('U'.repeat(22)));
  });

  it('buildPrepared reports draft problems without failing (a company named with digits)', async () => {
    const w = world();
    const p = await buildPrepared({ ...JOB, company: '3M Tile', card: null }, w.deps);
    expect(p.problems.join(' ')).toMatch(/number or figure/);
  });
});

describe('defaultPrepareDeps', () => {
  it('links to PUBLIC_APP_URL without a trailing slash, else the enterprise site', () => {
    expect(defaultPrepareDeps({ PUBLIC_APP_URL: 'https://staging.example/' } as NodeJS.ProcessEnv).baseUrl).toBe('https://staging.example');
    expect(defaultPrepareDeps({} as NodeJS.ProcessEnv).baseUrl).toBe('https://enterprise.colaberry.ai');
    expect(defaultPrepareDeps({} as NodeJS.ProcessEnv).mint()).toMatch(/^[A-Za-z0-9_-]{22}$/);
  });
});
