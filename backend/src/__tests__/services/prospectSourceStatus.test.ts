/**
 * A prospect search that never ran must not look like a search that found nobody
 * (board change request 502163fe). Covers the single search, the bulk search and the
 * two responses built on it. No network, no database.
 */
const mockEnv = { apolloEnabled: false, apolloApiKey: 'test-key' };
jest.mock('../../config/env', () => ({ env: mockEnv }));

const mockClaim = jest.fn();
jest.mock('../../services/apolloCreditGuard', () => ({
  ...jest.requireActual('../../services/apolloCreditGuard'),
  claimApolloCall: (...args: unknown[]) => mockClaim(...args),
}));

jest.mock('../../models/Lead', () => ({ __esModule: true, default: { findOne: jest.fn(), create: jest.fn() } }));
jest.mock('../../services/ghlService', () => ({ syncNewLeadToGhl: jest.fn() }));
jest.mock('../../services/icpInsightService', () => ({ getInsights: jest.fn(), getTargetingRecommendations: jest.fn() }));
jest.mock('../../services/campaignService', () => ({ enrollLeadsInCampaign: jest.fn() }));

const mockCampaignType = { type: 'cold_outbound' };
jest.mock('../../models', () => ({
  ICPProfile: { findByPk: jest.fn(async (id: string) => (id === 'missing' ? null : { id, person_titles: ['CTO'] })) },
  Campaign: { findByPk: jest.fn(async () => mockCampaignType) },
  CampaignLead: { update: jest.fn() },
}));

import { searchPeople } from '../../services/apolloService';
import {
  searchApolloFromProfileBulk,
  searchApolloFromProfileBulkWithStatus,
} from '../../services/icpApolloSearch';
import { scorePreviewFromProfile, searchAndEnrollFromProfile } from '../../services/icpProfileService';

const OK = { source_status: 'ok', unavailable_reason: null, unavailable_message: null };
const IMPORT_OFF = {
  source_status: 'unavailable',
  unavailable_reason: 'list_import_off',
  unavailable_message: 'Source unavailable: list import switched off',
};

let fetchMock: jest.Mock;
const respondWith = (people: object[], total = people.length) =>
  fetchMock.mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ people, total_entries: total }) });
const page = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `p${i}` }));

beforeEach(() => {
  mockEnv.apolloEnabled = true;
  mockCampaignType.type = 'cold_outbound';
  mockClaim.mockReset().mockResolvedValue({ allowed: true, dailyCount: 1, perRunCount: 1 });
  fetchMock = jest.fn();
  (global as any).fetch = fetchMock;
  jest.spyOn(console, 'warn').mockImplementation(() => {});
  jest.spyOn(console, 'log').mockImplementation(() => {});
});

describe('searchPeople', () => {
  it('import off: says the source is unavailable and calls nothing', async () => {
    mockEnv.apolloEnabled = false;
    expect(await searchPeople({})).toEqual({ people: [], total: 0, page: 1, per_page: 25, ...IMPORT_OFF });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('import on, nobody matches: an empty list with status ok', async () => {
    respondWith([]);
    expect(await searchPeople({})).toEqual({ people: [], total: 0, page: 1, per_page: 25, ...OK });
  });

  it.each([
    ['apollo_daily_cap_reached', 'credit_limit_reached'],
    ['apollo_per_run_cap_reached', 'credit_limit_reached'],
    ['apollo_counter_unavailable', 'credit_counter_unavailable'],
  ])('guard refusal %s: unavailable with reason %s', async (guardReason, expected) => {
    mockClaim.mockResolvedValue({ allowed: false, reason: guardReason, detail: 'x' });
    expect(await searchPeople({})).toMatchObject({ people: [], source_status: 'unavailable', unavailable_reason: expected });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('an upstream error is still thrown, not reported as an empty list', async () => {
    fetchMock.mockResolvedValueOnce({ ok: false, status: 400, text: async () => 'bad' });
    await expect(searchPeople({})).rejects.toThrow('Apollo API error 400');
  });
});

describe('bulk search from a profile', () => {
  it('import off: unavailable, asked once, and the same on a second run', async () => {
    mockEnv.apolloEnabled = false;
    const first = await searchApolloFromProfileBulkWithStatus('p1', 100);
    expect(first).toEqual({ people: [], ...IMPORT_OFF });
    expect(await searchApolloFromProfileBulkWithStatus('p1', 100)).toEqual(first);
  });

  it('import on, nobody matches: ok and empty', async () => {
    respondWith([]);
    expect(await searchApolloFromProfileBulkWithStatus('p1', 100)).toEqual({ people: [], ...OK });
  });

  it('collects across pages and stops at maxLeads', async () => {
    respondWith(page(100), 500);
    respondWith(page(100), 500);
    const result = await searchApolloFromProfileBulkWithStatus('p1', 150);
    expect(result.people).toHaveLength(150);
    expect(result.source_status).toBe('ok');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('cut off part way: keeps what was found and says the list is incomplete', async () => {
    respondWith(page(100), 500);
    mockClaim
      .mockResolvedValueOnce({ allowed: true, dailyCount: 1, perRunCount: 1 })
      .mockResolvedValueOnce({ allowed: false, reason: 'apollo_daily_cap_reached', detail: 'x' });
    const result = await searchApolloFromProfileBulkWithStatus('p1', 300);
    expect(result.people).toHaveLength(100);
    expect(result.source_status).toBe('unavailable');
  });

  it('the older call still returns a plain array', async () => {
    respondWith(page(2));
    expect(await searchApolloFromProfileBulk('p1', 100)).toHaveLength(2);
  });

  it('an unknown profile still throws', async () => {
    await expect(searchApolloFromProfileBulkWithStatus('missing')).rejects.toThrow('ICP Profile missing not found');
  });
});

describe('responses built on the search', () => {
  it.each(['cold_outbound', 'warm_nurture'])('search-and-enroll carries the status (%s)', async (type) => {
    mockCampaignType.type = type;
    mockEnv.apolloEnabled = false;
    expect(await searchAndEnrollFromProfile('p1', 'c1')).toMatchObject({ imported: 0, ...IMPORT_OFF });
    mockEnv.apolloEnabled = true;
    respondWith([]);
    expect(await searchAndEnrollFromProfile('p1', 'c1')).toMatchObject({ imported: 0, ...OK });
  });

  it('score preview carries the status', async () => {
    mockEnv.apolloEnabled = false;
    expect(await scorePreviewFromProfile('p1', 'c1')).toMatchObject({ results: [], pool_total: 0, ...IMPORT_OFF });
    mockEnv.apolloEnabled = true;
    respondWith([]);
    expect(await scorePreviewFromProfile('p1', 'c1')).toMatchObject({ results: [], pool_total: 0, ...OK });
  });
});
