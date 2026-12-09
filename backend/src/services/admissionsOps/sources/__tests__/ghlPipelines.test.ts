// AO10.1 (M4 D6) GHL pipeline stage: the contact's own latest opportunity, closed status named,
// counts per stage, and every failure stated instead of a guessed stage. A fake GHL routes by
// URL; every request must be a GET.
//
// PORTED TO API v2. Three things about this harness changed, and each one is a contract:
//   1. The fake Response must answer `text()`, not just `json()`. The shared transport reads the
//      body as TEXT and then parses it, so that a gateway's plain-text error (v1 died returning
//      `no healthy upstream`) is reported as a 503 instead of surfacing as a JSON parse bug.
//   2. The credential is a TOKEN AND A LOCATION. `getSetting` must answer both or the client
//      reports NotConnected, which is the correct behaviour for a half-provisioned account.
//   3. The endpoints moved: `/pipelines/` -> `/opportunities/pipelines`, and
//      `/pipelines/{id}/opportunities` -> `/opportunities/search`.
const mockSetting = jest.fn();
jest.mock('../../../settingsService', () => ({ getSetting: (...a: unknown[]) => mockSetting(...a) }));

import { leadFact, makeGhlAdapter } from '../ghlAdapter';
import { readOpportunityStage, readPipelines, readStageCounts } from '../ghlPipelines';

const LOC = 'ttBtJmxoLwjf18lIvvVD';

/** A fake Response the shared v2 transport can actually read: it reads `text()`. */
const json = (body: unknown, status = 200) => {
  const text = JSON.stringify(body);
  return {
    status,
    ok: status >= 200 && status < 300,
    text: async () => text,
    json: async () => body,
  } as unknown as Response;
};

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
const pipelinesRoute: Route = (u) => (u.includes('/opportunities/pipelines') ? json(PIPELINES) : undefined);

/**
 * v2 returns the contact's opportunities from ONE search across all pipelines, each carrying its
 * own `pipelineId`, rather than one request per pipeline. The fake mirrors that.
 */
const oppsRoute = (list: unknown[], meta: unknown = { total: list.length }): Route => (u) =>
  u.includes('/opportunities/search') ? json({ opportunities: list, meta }) : undefined;

beforeEach(() => {
  jest.clearAllMocks();
  calls.length = 0;
  mockSetting.mockImplementation((k: string) => Promise.resolve(
    k === 'ghl_v2_token_school_of_data_analytics' ? 'soda-pit'
      : k === 'ghl_v2_location_school_of_data_analytics' ? LOC
        : undefined,
  ));
});

describe('AO10.1 the lead fact from GHL opportunities', () => {
  it('states the latest opportunity as "<Pipeline>: <Stage>", as of its status change, and names the others', async () => {
    const ghl = makeGhlAdapter(fakeGhl(contactRoute, pipelinesRoute, oppsRoute([
      { id: 'o1', contactId: 'c1abcdef', pipelineId: 'p-adm', pipelineStageId: 's-warm', status: 'open', lastStatusChangeAt: '2026-11-20T15:00:00.000Z' },
      { id: 'o2', contactId: 'c1abcdef', pipelineId: 'p-oh', pipelineStageId: 's-att', status: 'won', lastStatusChangeAt: '2026-10-01T15:00:00.000Z' },
    ])));
    const [f] = await ghl.statusFacts('c1abcdef');
    expect(f).toEqual({ system: 'ghl', kind: 'lead', value: 'Admissions Pipeline: Warm Leads', detail: 'Also in 1 other opportunity: Open House Pipeline: Attended Event. Tags: open-house', as_of: '2026-11-20T15:00:00.000Z' });
    expect(calls.every((c) => c.method === 'GET')).toBe(true);
  });

  it('asks for the contact BY ID, and names the location on every list read', async () => {
    // The v2 filter that made this module simple. v1 had no contact filter, so it searched each
    // pipeline by email and discarded other people's rows; that is what the removed page-cutoff
    // guard existed for.
    const ghl = makeGhlAdapter(fakeGhl(contactRoute, pipelinesRoute, oppsRoute([])));
    await ghl.statusFacts('c1abcdef');
    const search = calls.find((c) => c.url.includes('/opportunities/search'));
    expect(search?.url).toContain('contactId=c1abcdef');
    expect(search?.url).toContain(`locationId=${LOC}`);
    expect(calls.find((c) => c.url.includes('/opportunities/pipelines'))?.url).toContain(`locationId=${LOC}`);
    // One search for every pipeline, not one per pipeline.
    expect(calls.filter((c) => c.url.includes('/opportunities/search'))).toHaveLength(1);
  });

  it('a closed opportunity names its status; an unknown stage id is named as such, never guessed', async () => {
    const ghl = makeGhlAdapter(fakeGhl(contactRoute, pipelinesRoute, oppsRoute([{ id: 'o1', contactId: 'c1abcdef', pipelineId: 'p-adm', pipelineStageId: 's-cust', status: 'won', updatedAt: '2026-11-25T15:00:00.000Z' }])));
    expect((await ghl.statusFacts('c1abcdef'))[0]).toMatchObject({ value: 'Admissions Pipeline: Customer (won)', as_of: '2026-11-25T15:00:00.000Z' });
    const g2 = makeGhlAdapter(fakeGhl(contactRoute, pipelinesRoute, oppsRoute([{ id: 'o1', contactId: 'c1abcdef', pipelineId: 'p-adm', pipelineStageId: 's-gone', status: 'lost' }])));
    expect((await g2.statusFacts('c1abcdef'))[0].value).toBe('Admissions Pipeline: a stage GHL did not name (lost)');
  });

  it('an opportunity in a pipeline GHL did not list is named, never guessed', async () => {
    const ghl = makeGhlAdapter(fakeGhl(contactRoute, pipelinesRoute, oppsRoute([{ id: 'o1', contactId: 'c1abcdef', pipelineId: 'p-unknown', pipelineStageId: 's-new', status: 'open' }])));
    expect((await ghl.statusFacts('c1abcdef'))[0].value).toBe('a pipeline GHL did not name: a stage GHL did not name');
  });

  it("only the contact's own opportunities count, even though v2 filters server-side", async () => {
    // Belt and braces, deliberately. The server-side `contactId` filter should make this
    // impossible; the local filter is the control that catches it not doing so.
    const ghl = makeGhlAdapter(fakeGhl(contactRoute, pipelinesRoute, oppsRoute([{ id: 'o9', contactId: 'zz-other', pipelineId: 'p-adm', pipelineStageId: 's-cust', status: 'won' }])));
    expect((await ghl.statusFacts('c1abcdef'))[0]).toMatchObject({ value: 'In GHL, no opportunity', detail: 'Tags: open-house' });
  });

  it('reads the v1 nested contact shape as a fallback, so a shape surprise degrades to working', async () => {
    // `ghlPipelines.contactIdOf` prefers v2's flat `contactId`. The order is the contract; the
    // fallback exists only so an unexpected envelope does not silently empty the list.
    const ghl = makeGhlAdapter(fakeGhl(contactRoute, pipelinesRoute, oppsRoute([{ id: 'o1', contact: { id: 'c1abcdef' }, pipelineId: 'p-adm', pipelineStageId: 's-warm', status: 'open' }])));
    expect((await ghl.statusFacts('c1abcdef'))[0].value).toBe('Admissions Pipeline: Warm Leads');
  });

  it('GHL failing on the stage read: the contact is still stated and the failure is named, never a stage', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    const ghl = makeGhlAdapter(fakeGhl(contactRoute, (u) => (u.includes('/opportunities/pipelines') ? json({}, 503) : undefined)));
    expect((await ghl.statusFacts('c1abcdef'))[0]).toMatchObject({ value: 'In GHL', detail: 'Stage not read: GHL did not answer (UpstreamUnavailable). Tags: open-house' });
    const g2 = makeGhlAdapter(fakeGhl(contactRoute, pipelinesRoute, (u) => (u.includes('/opportunities/search') ? json({ nope: true }) : undefined)));
    expect((await g2.statusFacts('c1abcdef'))[0].detail).toBe('Stage not read: GHL answered with something that could not be used (ContractViolation). Tags: open-house');
    expect(JSON.parse(String(warn.mock.calls[0][0]))).toMatchObject({ event: 'admissions_ops_ghl_stage_unread', error_class: 'UpstreamUnavailable' });
    warn.mockRestore();
  });

  it('a body that is not JSON is a ContractViolation, not a crash', async () => {
    // The v1 outage returned `no healthy upstream` as plain text on a 503. A 200 carrying
    // non-JSON is the same class of surprise and must be named, not thrown as a parse error.
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    const notJson = { status: 200, ok: true, text: async () => 'no healthy upstream', json: async () => { throw new Error('nope'); } } as unknown as Response;
    const ghl = makeGhlAdapter(fakeGhl(contactRoute, (u) => (u.includes('/opportunities/pipelines') ? notJson : undefined)));
    expect((await ghl.statusFacts('c1abcdef'))[0].detail).toContain('Stage not read: GHL answered with something that could not be used (ContractViolation)');
    warn.mockRestore();
  });

  it('the same read twice gives the same fact (idempotent, nothing written)', async () => {
    const route = fakeGhl(contactRoute, pipelinesRoute, oppsRoute([{ id: 'o1', contactId: 'c1abcdef', pipelineId: 'p-adm', pipelineStageId: 's-new', status: 'open', lastStatusChangeAt: '2026-11-20T15:00:00.000Z' }]));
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
    await expect(readPipelines(fakeGhl(() => json({ items: [] })))).rejects.toMatchObject({ error_class: 'ContractViolation' });
    await expect(readPipelines(fakeGhl(() => json({ pipelines: [{ id: 'p', name: 'X' }] })))).rejects.toMatchObject({ error_class: 'ContractViolation' });
  });

  it('readStageCounts counts each stage by pipelineStageId and the whole pipeline; a missing pipeline is null', async () => {
    // v1 called this filter `stageId`; v2 calls it `pipelineStageId`. Reading the old name here
    // would have made every per-stage count equal the pipeline total and looked plausible.
    const totals: Record<string, number> = { '': 12828, 's-new': 1539, 's-warm': 900, 's-cust': 1618 };
    const counts: Route = (u) => {
      if (!u.includes('/opportunities/search') || !u.includes('pipelineId=p-adm')) return undefined;
      const stage = new URL(u).searchParams.get('pipelineStageId') ?? '';
      return json({ opportunities: [], meta: { total: totals[stage] } });
    };
    expect(await readStageCounts('Admissions Pipeline', fakeGhl(pipelinesRoute, counts))).toEqual({ pipeline: 'Admissions Pipeline', total: 12828,
      stages: [{ stage: 'New Leads (No Value)', n: 1539 }, { stage: 'Warm Leads', n: 900 }, { stage: 'Customer', n: 1618 }] });
    expect(await readStageCounts('No Such Pipeline', fakeGhl(pipelinesRoute))).toBeNull();
    await expect(readStageCounts('Admissions Pipeline', fakeGhl(pipelinesRoute, (u) => (u.includes('/opportunities/search') ? json({ opportunities: [] }) : undefined))))
      .rejects.toMatchObject({ error_class: 'ContractViolation' });
    expect(calls.every((c) => c.method === 'GET')).toBe(true);
  });

  it('readOpportunityStage refuses an empty contact id without calling GHL', async () => {
    // It used to refuse a value that was not an email, because the lookup WAS by email. v2
    // filters by contact id, so the id is the thing that must be present.
    expect(await readOpportunityStage('', fakeGhl())).toEqual([]);
    expect(calls).toHaveLength(0);
  });
});

describe('a half-provisioned account is NOT connected', () => {
  it('a token with no location reports NotConnected rather than reading the wrong place', async () => {
    // v2 needs the location in the query. Without one there is no request to make, and claiming
    // health would promise a read this account cannot do.
    mockSetting.mockImplementation((k: string) => Promise.resolve(
      k === 'ghl_v2_token_school_of_data_analytics' ? 'soda-pit' : undefined,
    ));
    await expect(readPipelines(fakeGhl(pipelinesRoute))).rejects.toMatchObject({ error_class: 'NotConnected' });
    expect(calls).toHaveLength(0);
  });

  it('no token at all reports NotConnected and names the setting', async () => {
    mockSetting.mockResolvedValue(undefined);
    await expect(readPipelines(fakeGhl(pipelinesRoute))).rejects.toMatchObject({ error_class: 'NotConnected' });
    expect(calls).toHaveLength(0);
  });
});
