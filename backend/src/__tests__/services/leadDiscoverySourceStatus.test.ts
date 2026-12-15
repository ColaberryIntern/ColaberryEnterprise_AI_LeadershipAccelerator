/**
 * The lead discovery agent used to log "Discovered 0 leads" while the list import was
 * off. It now has to say the source was unavailable (board change request 502163fe).
 */
const mockEnv = { apolloEnabled: false };
jest.mock('../../config/env', () => ({ env: mockEnv }));

const mockQuota = jest.fn();
const mockSearch = jest.fn();
jest.mock('../../services/apolloService', () => ({
  getApolloQuota: () => mockQuota(),
  importApolloResults: jest.fn(),
}));
jest.mock('../../services/icpProfileService', () => ({
  searchApolloFromProfileBulkWithStatus: (...args: unknown[]) => mockSearch(...args),
}));
jest.mock('../../services/campaignService', () => ({ enrollLeadsInCampaign: jest.fn() }));
jest.mock('../../models', () => {
  const campaign = {
    id: 'c1', name: 'Test', status: 'active', campaign_mode: 'autonomous', icpProfiles: [{ id: 'p1', name: 'P' }],
  };
  return {
    Campaign: { findAll: jest.fn(async () => [campaign]), findByPk: jest.fn(async () => campaign) },
    ICPProfile: {}, Lead: { findOne: jest.fn() }, LeadRecommendation: { findOne: jest.fn(), create: jest.fn() },
  };
});

import { runApolloLeadIntelligenceAgent } from '../../services/agents/apolloLeadIntelligenceAgent';

const run = async () => (await runApolloLeadIntelligenceAgent('a1', {})).actions_taken[0];

beforeEach(() => {
  jest.spyOn(console, 'warn').mockImplementation(() => {});
  jest.spyOn(console, 'log').mockImplementation(() => {});
});

it('import off: the agent records an unavailable source, not zero leads', async () => {
  mockEnv.apolloEnabled = false;
  mockQuota.mockResolvedValue({ available: false, message: 'Apollo disabled' });
  const action = await run();
  expect(action).toMatchObject({
    action: 'lead_discovery_source_unavailable', result: 'skipped', after_state: { source_status: 'unavailable' },
  });
  expect(action.reason).toContain('Source unavailable: list import switched off');
  expect(mockSearch).not.toHaveBeenCalled();
});

it('import on but the source is failing: unavailable, without blaming the switch', async () => {
  mockEnv.apolloEnabled = true;
  mockQuota.mockResolvedValue({ available: false, message: 'Apollo API unreachable' });
  const action = await run();
  expect(action.action).toBe('lead_discovery_source_unavailable');
  expect(action.reason).not.toContain('switched off');
});

it('the credit guard refuses mid-run: unavailable', async () => {
  mockEnv.apolloEnabled = true;
  mockQuota.mockResolvedValue({ available: true, message: '' });
  mockSearch.mockResolvedValue({
    people: [], source_status: 'unavailable', unavailable_reason: 'credit_limit_reached',
    unavailable_message: 'Source unavailable: search credit limit reached',
  });
  expect((await run()).reason).toContain('credit limit reached');
});

it('import on and nobody matches: a completed run with zero leads', async () => {
  mockEnv.apolloEnabled = true;
  mockQuota.mockResolvedValue({ available: true, message: '' });
  mockSearch.mockResolvedValue({ people: [], source_status: 'ok', unavailable_reason: null, unavailable_message: null });
  const action = await run();
  expect(action).toMatchObject({ action: 'lead_discovery_completed', after_state: { source_status: 'ok' } });
  expect(action.reason).toMatch(/^Discovered 0 leads/);
});
