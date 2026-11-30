// AO10.1 (M4 D6) GHL pipeline stage: the contact's own latest opportunity, closed status named, counts per stage, and
// every failure stated instead of a guessed stage. A fake GHL routes by URL; every request must be a GET.
const mockSetting = jest.fn();
jest.mock('../../../settingsService', () => ({ getSetting: (...a: unknown[]) => mockSetting(...a) }));

import { leadFact, makeGhlAdapter } from '../ghlAdapter';
import { readOpportunityStage, readPipelines, readStageCounts } from '../ghlPipelines';

const json = (body: unknown, status = 200) => ({ status, ok: status >= 200 && status < 300, json: async () => body }) as unknown as Response;
const PIPELINES = { pipelines: [
  { id: 'p-adm', name: 'Admissions Pipeline', stages: [{ id: 's-new', name: 'New Leads (No Value)' }, { id: 's-warm', name: 'Warm Leads' }, { id: 's-cust', name: 'Customer' }] },
  { id: 'p-oh', name: 'Open House Pipeline', stages: [{ id: 's-reg', name: 'Registered' }, { id: 's-att', name: 'Attended Event' }] },
] };
const CONTACT = { contact: { id: 'c1abcdef', email: 'renee.okafor@example.test', tags: ['open-house'] } };
type Route = (url: string) => Response | undefined;
const calls: Array<{ url: string; method: string }> = [];
const fakeGhl = (...routes: Route[]) => jest.fn(async (url: string, init: RequestInit) => {
  calls.push({ url, method: init.method ?? 'GET' });
  for (const r of routes) { const hit = r(url); if (hit) return hit; }
  throw new Error(`unrouted ${url}`);
}) as unknown as typeof fetch;
const contactRoute: Route = (u) => (u.includes('/contacts/c1abcdef') ? json(CONTACT) : undefined);
const pipelinesRoute: Route = (u) => (u.endsWith('/pipelines/') ? json(PIPELINES) : undefined);
const opps = (byPipeline: Record<string, unknown[]>): Route => (u) => {
  const m = u.match(/\/pipelines\/([^/]+)\/opportunities/);
  return m ? json({ opportunities: byPipeline[m[1]] ?? [], meta: { total: 0 } }) : undefined;
};

beforeEach(() => { jest.clearAllMocks(); calls.length = 0; mockSetting.mockResolvedValue('soda-key'); });

describe('AO10.1 the lead fact from GHL opportunities', () => {
  it('states the latest opportunity as "<Pipeline>: <Stage>", as of its status change, and names the others', async () => {
    const ghl = makeGhlAdapter(fakeGhl(contactRoute, pipelinesRoute, opps({
      'p-adm': [{ id: 'o1', contact: { id: 'c1abcdef' }, pipelineStageId: 's-warm', status: 'open', lastStatusChangeAt: '2026-11-20T15:00:00.000Z' }],
      'p-oh': [{ id: 'o2', contact: { id: 'c1abcdef' }, pipelineStageId: 's-att', status: 'won', lastStatusChangeAt: '2026-10-01T15:00:00.000Z' }],
    })));
    const [f] = await ghl.statusFacts('c1abcdef');
    expect(f).toEqual({ system: 'ghl', kind: 'lead', value: 'Admissions Pipeline: Warm Leads', detail: 'Also in 1 other opportunity: Open House Pipeline: Attended Event. Tags: open-house', as_of: '2026-11-20T15:00:00.000Z' });
    expect(calls.every((c) => c.method === 'GET')).toBe(true);
    expect(calls.filter((c) => c.url.includes('/opportunities?query=renee.okafor%40example.test'))).toHaveLength(2);
  });

  it('a closed opportunity names its status; an unknown stage id is named as such, never guessed', async () => {
    const ghl = makeGhlAdapter(fakeGhl(contactRoute, pipelinesRoute, opps({ 'p-adm': [{ id: 'o1', contact: { id: 'c1abcdef' }, pipelineStageId: 's-cust', status: 'won', updatedAt: '2026-11-25T15:00:00.000Z' }] })));
    expect((await ghl.statusFacts('c1abcdef'))[0]).toMatchObject({ value: 'Admissions Pipeline: Customer (won)', as_of: '2026-11-25T15:00:00.000Z' });
    const g2 = makeGhlAdapter(fakeGhl(contactRoute, pipelinesRoute, opps({ 'p-adm': [{ id: 'o1', contact: { id: 'c1abcdef' }, pipelineStageId: 's-gone', status: 'lost' }] })));
    expect((await g2.statusFacts('c1abcdef'))[0].value).toBe('Admissions Pipeline: a stage GHL did not name (lost)');
  });

  it('only the contact\'s own opportunities count: GHL\'s fuzzy query returning someone else is ignored', async () => {
    const ghl = makeGhlAdapter(fakeGhl(contactRoute, pipelinesRoute, opps({ 'p-adm': [{ id: 'o9', contact: { id: 'zz-other' }, pipelineStageId: 's-cust', status: 'won' }] })));
    expect((await ghl.statusFacts('c1abcdef'))[0]).toMatchObject({ value: 'In GHL, no opportunity', detail: 'Tags: open-house' });
  });

  it('a full page of matches for other contacts is "not read", never "no opportunity"', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    const others = Array.from({ length: 20 }, (_, k) => ({ id: `o${k}`, contact: { id: `other${k}` }, pipelineStageId: 's-new', status: 'open' }));
    const ghl = makeGhlAdapter(fakeGhl(contactRoute, pipelinesRoute, opps({ 'p-adm': others })));
    expect((await ghl.statusFacts('c1abcdef'))[0]).toMatchObject({ value: 'In GHL', detail: 'Stage not read: GHL answered with something that could not be used (ContractViolation). Tags: open-house' });
    warn.mockRestore();
  });

  it('GHL failing on the stage read: the contact is still stated and the failure is named, never a stage', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    const ghl = makeGhlAdapter(fakeGhl(contactRoute, (u) => (u.endsWith('/pipelines/') ? json({}, 503) : undefined)));
    expect((await ghl.statusFacts('c1abcdef'))[0]).toMatchObject({ value: 'In GHL', detail: 'Stage not read: GHL did not answer (UpstreamUnavailable). Tags: open-house' });
    const g2 = makeGhlAdapter(fakeGhl(contactRoute, pipelinesRoute, (u) => (u.includes('/opportunities') ? json({ nope: true }) : undefined)));
    expect((await g2.statusFacts('c1abcdef'))[0].detail).toBe('Stage not read: GHL answered with something that could not be used (ContractViolation). Tags: open-house');
    expect(JSON.parse(String(warn.mock.calls[0][0]))).toMatchObject({ event: 'admissions_ops_ghl_stage_unread', error_class: 'UpstreamUnavailable' });
    warn.mockRestore();
  });

  it('the same read twice gives the same fact (idempotent, nothing written)', async () => {
    const route = fakeGhl(contactRoute, pipelinesRoute, opps({ 'p-adm': [{ id: 'o1', contact: { id: 'c1abcdef' }, pipelineStageId: 's-new', status: 'open', lastStatusChangeAt: '2026-11-20T15:00:00.000Z' }] }));
    const ghl = makeGhlAdapter(route);
    expect(await ghl.statusFacts('c1abcdef')).toEqual(await ghl.statusFacts('c1abcdef'));
    expect(calls.every((c) => c.method === 'GET')).toBe(true);
  });

  it('leadFact boundaries: no opportunities, no tags, many others capped at three named', () => {
    const at = '2026-11-30T12:00:00.000Z';
    expect(leadFact({ id: 'x' }, [], at)).toEqual({ system: 'ghl', kind: 'lead', value: 'In GHL, no opportunity', detail: null, as_of: at });
    const many = ['A', 'B', 'C', 'D', 'E'].map((p) => ({ pipeline: p, stage: 's', status: 'open', changed_at: null }));
    expect(leadFact({ id: 'x' }, many, at)).toMatchObject({ value: 'A: s', detail: 'Also in 4 other opportunities: B: s; C: s; D: s', as_of: at });
  });
});

describe('AO10.1 pipelines and counts', () => {
  it('readPipelines validates the shape: no array or a pipeline without stages is a ContractViolation', async () => {
    expect((await readPipelines(fakeGhl(pipelinesRoute))).map((p) => p.name)).toEqual(['Admissions Pipeline', 'Open House Pipeline']);
    await expect(readPipelines(fakeGhl((u) => json({ items: [] })))).rejects.toMatchObject({ error_class: 'ContractViolation' });
    await expect(readPipelines(fakeGhl(() => json({ pipelines: [{ id: 'p', name: 'X' }] })))).rejects.toMatchObject({ error_class: 'ContractViolation' });
  });

  it('readStageCounts counts each stage by stageId and the whole pipeline; a missing pipeline is null', async () => {
    const totals: Record<string, number> = { '': 12828, 's-new': 1539, 's-warm': 900, 's-cust': 1618 };
    const counts: Route = (u) => {
      if (!u.includes('/pipelines/p-adm/opportunities')) return undefined;
      const stage = new URL(u).searchParams.get('stageId') ?? '';
      return json({ opportunities: [], meta: { total: totals[stage] } });
    };
    expect(await readStageCounts('Admissions Pipeline', fakeGhl(pipelinesRoute, counts))).toEqual({ pipeline: 'Admissions Pipeline', total: 12828,
      stages: [{ stage: 'New Leads (No Value)', n: 1539 }, { stage: 'Warm Leads', n: 900 }, { stage: 'Customer', n: 1618 }] });
    expect(await readStageCounts('No Such Pipeline', fakeGhl(pipelinesRoute))).toBeNull();
    await expect(readStageCounts('Admissions Pipeline', fakeGhl(pipelinesRoute, (u) => (u.includes('/opportunities') ? json({ opportunities: [] }) : undefined))))
      .rejects.toMatchObject({ error_class: 'ContractViolation' });
    expect(calls.every((c) => c.method === 'GET')).toBe(true);
  });

  it('readOpportunityStage refuses a value that is not an email without calling GHL', async () => {
    expect(await readOpportunityStage('not an email', 'c1abcdef', fakeGhl())).toEqual([]);
    expect(calls).toHaveLength(0);
  });
});
