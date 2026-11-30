const mockLinks = jest.fn();
jest.mock('../../../models/AdmissionsOpsIdentityLink', () => ({ __esModule: true, default: { findAll: (...a: unknown[]) => mockLinks(...a) } }));
const mockSystems = jest.fn();
jest.mock('../sources/freshnessService', () => ({ readSystems: (...a: unknown[]) => mockSystems(...a) }));
// Fixture adapters marked live per test (the real registry keeps fixtures "not connected").
let mockLiveIds = new Set<string>();
jest.mock('../sources/sourceRegistry', () => {
  const { FIXTURE_ADAPTERS } = jest.requireActual('../sources/fixtureAdapters');
  const { guarded } = jest.requireActual('../sources/sourceRegistry');
  return { allSources: () => FIXTURE_ADAPTERS.map((a: { id: string }) => guarded({ ...a, connection: mockLiveIds.has(a.id) ? 'live' : 'fixture' }, { timeoutMs: 1000, retries: 0, backoffMs: [], failureThreshold: 99, cooldownMs: 1 })) };
});

const mockFailures = jest.fn();
jest.mock('../payments/paymentsQueries', () => ({ readFailures: (...a: unknown[]) => mockFailures(...a) }));
const mockAccess = jest.fn();
jest.mock('../support/supportQueries', () => ({ readAccess: (...a: unknown[]) => mockAccess(...a), readOpenTickets: jest.fn(), readPaidWithoutAccess: jest.fn() }));
const mockAdmissions = jest.fn();
jest.mock('../admissions/admissionsOverview', () => ({ buildAdmissions: (...a: unknown[]) => mockAdmissions(...a) }));
const mockVersions = jest.fn();
jest.mock('../knowledge/knowledgeStore', () => ({ allVersions: (...a: unknown[]) => mockVersions(...a) }));
import { READ_ACTIONS, isReadAction, runReadAction } from '../agentReadActions';
import { ACTIONS } from '../agentManifest';

const NOW = new Date('2026-11-29T15:00:00.000Z');
const SYNC = '2026-11-29T14:55:00.000Z';
const RENEE = 'app_colaberry-renee-okafor';
beforeEach(() => {
  jest.clearAllMocks();
  mockLiveIds = new Set(['app_colaberry', 'ghl', 'tfc', 'paysimple', 'gmail', 'zendesk']);
  mockSystems.mockResolvedValue([{ id: 'app_colaberry', name: 'app.colaberry', record_for: 'x', status: 'ok', synced_at: SYNC }]);
  mockLinks.mockResolvedValue([
    { enterprise_ref: RENEE, system: 'tfc', system_id: 'tfc-renee-okafor', status: 'linked', match_method: 'system_id', confidence: 'high', reason: null },
    { enterprise_ref: RENEE, system: 'gmail', system_id: 'gmail-renee-okafor', status: 'linked', match_method: 'email', confidence: 'high', reason: null },
  ]);
});

describe('AO4.3 the read actions are exactly the five, all level 1 or 2 and available', () => {
  it('matches the manifest', () => {
    for (const id of READ_ACTIONS) expect(ACTIONS.get(id)).toMatchObject({ available: true, kind: 'view' });
    expect(READ_ACTIONS.every((id) => ACTIONS.get(id)!.level <= 2)).toBe(true);
    expect(isReadAction('student360.draftMessage')).toBe(false);
    expect(isReadAction(undefined)).toBe(false);
  });
});

describe('AO4.3 per action: data plus every record read', () => {
  it('students.search reads the live systems and returns each hit as a source', async () => {
    const r = await runReadAction('students.search', { query: 'renee.okafor@example.test' }, NOW);
    if (!r.ok || r.data.kind !== 'search') throw new Error('expected search');
    expect(r.sample).toBe(false);
    expect(r.data.hits.length).toBeGreaterThan(0);
    expect(r.sources).toEqual(expect.arrayContaining([{ system: 'app_colaberry', ref: RENEE }, { system: 'ghl', ref: 'ghl-renee-okafor' }]));
    expect(r.data.not_connected).toEqual(['retool', 'sheets']);
  });

  it('students.filter matches each status separately and says the list is sample', async () => {
    const r = await runReadAction('students.filter', { status: 'Cancelled' }, NOW);
    if (!r.ok || r.data.kind !== 'students') throw new Error('expected students');
    expect(r.sample).toBe(true);
    expect(r.data.rows.map((x) => x.ref)).toEqual(['sample-renee-okafor']);
    expect(r.data.rows[0]).toMatchObject({ academic: 'Active in IPBC', contract: 'Cancelled' }); // both, as given
    expect(r.sources).toEqual([{ system: 'sample', ref: 'sample-renee-okafor' }]);
    const none = await runReadAction('students.filter', { status: 'no such status' }, NOW);
    expect(none.ok && none.sources).toEqual([]);
  });

  it('student360.summarize: one statement per card and open item, each naming its system and record; deterministic', async () => {
    const r = await runReadAction('student360.summarize', { ref: RENEE }, NOW);
    if (!r.ok || r.data.kind !== 'summary') throw new Error('expected summary');
    const texts = r.data.statements.map((s) => s.text);
    expect(texts).toEqual(expect.arrayContaining(['Academic: Active (IPBC, attending).', 'Contract: Cancelled by TFC (Reason on record: nonpayment. Charge-off not confirmed.).']));
    expect(r.data.statements.find((s) => s.text.startsWith('Contract'))!.source).toEqual({ system: 'tfc', ref: 'tfc-renee-okafor' });
    expect(r.data.statements.find((s) => s.text.startsWith('Financial'))!.text).toMatch(/^Financial: not known\./);
    expect(r.data.statements.every((s) => s.source !== null || s.text.startsWith('Open'))).toBe(true);
    expect(r.sources).toEqual(expect.arrayContaining([{ system: 'app_colaberry', ref: RENEE }, { system: 'tfc', ref: 'tfc-renee-okafor' }, { system: 'gmail', ref: 'gmail-renee-okafor' }]));
    expect(r.sources.some((s) => s.system === 'paysimple')).toBe(false); // not linked, so not read
    expect(await runReadAction('student360.summarize', { ref: RENEE }, NOW)).toEqual(r);
  });

  it('student360.showHistory filters by source, and its sources narrow with it', async () => {
    const all = await runReadAction('student360.showHistory', { ref: RENEE }, NOW);
    const tfc = await runReadAction('student360.showHistory', { ref: RENEE, source: 'tfc' }, NOW);
    if (!all.ok || all.data.kind !== 'history' || !tfc.ok || tfc.data.kind !== 'history') throw new Error('expected history');
    expect(new Set(all.data.events.map((e) => e.system))).toEqual(new Set(['app_colaberry', 'tfc', 'gmail']));
    expect(tfc.data.events.map((e) => e.system)).toEqual(['tfc']);
    expect(tfc.sources).toEqual([{ system: 'tfc', ref: 'tfc-renee-okafor' }]);
  });

  it('today.explainItem restates the queue item with its source; the item id is the record read', async () => {
    const r = await runReadAction('today.explainItem', { itemId: 'q-renee' }, NOW);
    if (!r.ok || r.data.kind !== 'queue_item') throw new Error('expected item');
    expect(r.data.statements[0].text).toBe('Renee Okafor: Cancelled contract, active student.');
    expect(r.data.statements.some((s) => s.text.startsWith('Next step:'))).toBe(true);
    expect(r.sources).toEqual([{ system: 'today', ref: 'q-renee' }]);
    expect(r.sample).toBe(true);
  });

  it('an unknown student or item is not_found, never an empty success', async () => {
    expect(await runReadAction('student360.summarize', { ref: 'app_colaberry-nobody' }, NOW)).toEqual({ ok: false, reason: 'not_found' });
    expect(await runReadAction('student360.showHistory', { ref: 'sample-nobody' }, NOW)).toEqual({ ok: false, reason: 'not_found' });
    expect(await runReadAction('today.explainItem', { itemId: 'q-nope' }, NOW)).toEqual({ ok: false, reason: 'not_found' });
  });
});

describe('AO5.4 knowledge.searchPolicies: the current approved version, cited, or not known', () => {
  const V = { doc_key: 'withdrawals', kind: 'policy', title: 'Withdrawals', area: 'Payment', effective_on: '2026-01-01', body: 'A withdrawal must be in writing.', channel: null, created_by: 'a' };
  it('cites the current version as its source; a newer draft never answers', async () => {
    mockVersions.mockResolvedValue([{ ...V, version: 2, status: 'approved' }, { ...V, version: 3, status: 'draft', body: 'Withdrawal by text is fine.' }]);
    const r = await runReadAction('knowledge.searchPolicies', { query: 'withdrawal writing' }, NOW);
    expect(r).toMatchObject({ ok: true, data: { kind: 'policies', known: true, matches: [{ version: 2 }] }, sources: [{ system: 'knowledge', ref: 'withdrawals@v2' }] });
    expect(await runReadAction('knowledge.searchPolicies', { query: 'withdrawal text' }, NOW)).toMatchObject({ ok: true, data: { known: false, matches: [] }, sources: [] });
  });
});

describe('AO6.1 admissions.listFollowUps: each lead is a record read', () => {
  it('maps the follow-ups and cites each lead', async () => {
    mockAdmissions.mockResolvedValue({ follow_ups: [{ lead_id: 7, name: 'A', due_at: '2026-12-03T15:00:00.000Z', last_contact: null }, { lead_id: 8, name: 'B', due_at: '2026-12-03T16:00:00.000Z', last_contact: { at: '2026-11-10T15:00:00.000Z', channel: 'call', gist: null } }] });
    const r = await runReadAction('admissions.listFollowUps', {}, NOW);
    expect(r).toEqual({ ok: true, sample: false, data: { kind: 'follow_ups', items: [
      { lead_id: 7, name: 'A', due_at: '2026-12-03T15:00:00.000Z', last_contact_at: null, channel: null },
      { lead_id: 8, name: 'B', due_at: '2026-12-03T16:00:00.000Z', last_contact_at: '2026-11-10T15:00:00.000Z', channel: 'call' },
    ] }, sources: [{ system: 'lead', ref: '7' }, { system: 'lead', ref: '8' }] });
  });
});

describe('AO6.3 payments.listFailures: each student is a record read', () => {
  it('lists failures with one step', async () => {
    mockFailures.mockResolvedValue([{ enrollment_id: 'e5', full_name: 'Dana', plan: 'monthly', reason: 'Card expired', last_attempt: '2026-11-24T12:00:00Z' }]);
    expect(await runReadAction('payments.listFailures', {}, NOW)).toEqual({ ok: true, sample: false,
      data: { kind: 'failures', items: [{ enrollment_id: 'e5', name: 'Dana', plan: 'monthly', what_happened: 'Card expired', step: 'Send an update-card link' }] },
      sources: [{ system: 'app_colaberry', ref: 'e5' }] });
  });
});

describe('AO7.1 support.checkRecords: names the failed step and its source', () => {
  const REF = '8b2f7a8e-1c2d-4e5f-9a0b-1c2d3e4f5a6b';
  it('reads the three records; the sources are the systems actually checked', async () => {
    mockSystems.mockResolvedValue([{ id: 'paysimple', status: 'ok' }, { id: 'app_colaberry', status: 'ok' }]);
    mockAccess.mockResolvedValue([{ enrollment_id: REF, full_name: 'Marcus', payment_status: 'paid', status: 'active', portal_enabled: false, paysimple_charge: true, comp: false }]);
    const r = await runReadAction('support.checkRecords', { ref: REF }, NOW);
    expect(r).toMatchObject({ ok: true, data: { kind: 'access_check', first_failed: 'activation', result: 'failed' }, sources: [{ system: 'paysimple', ref: REF }, { system: 'app_colaberry', ref: REF }] });
    expect(mockAccess).toHaveBeenCalledWith([REF]);
  });
  it('a malformed or unknown reference is not found, and nothing is read for a malformed one', async () => {
    mockAccess.mockClear();
    expect(await runReadAction('support.checkRecords', { ref: "x' OR 1=1" }, NOW)).toEqual({ ok: false, reason: 'not_found' });
    expect(mockAccess).not.toHaveBeenCalled();
    mockAccess.mockResolvedValue([]);
    expect(await runReadAction('support.checkRecords', { ref: REF }, NOW)).toEqual({ ok: false, reason: 'not_found' });
  });
});
