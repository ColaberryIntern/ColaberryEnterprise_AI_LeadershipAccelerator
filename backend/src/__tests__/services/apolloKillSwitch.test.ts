/**
 * Apollo credit kill switch (CC-20260710-a9f2).
 *
 * Every Apollo endpoint burns paid credits. These tests prove that when
 * APOLLO_ENABLED is off (the default), no Apollo entry point makes a network
 * call — the scheduled lead-gen agents can keep running without spending a
 * single credit — and that flipping the flag on restores the call path.
 */

// Mutable env stub so each test can toggle the flag.
const mockEnv = { apolloEnabled: false, apolloApiKey: 'test-key' };
jest.mock('../../config/env', () => ({ env: mockEnv }));

// Stub the Sequelize model + GHL sync so importing apolloService doesn't pull
// in the full model graph or attempt a DB connection.
jest.mock('../../models/Lead', () => ({
  __esModule: true,
  default: { findOne: jest.fn(), create: jest.fn() },
}));
jest.mock('../../services/ghlService', () => ({ syncNewLeadToGhl: jest.fn() }));

// Stub the credit guard so these tests isolate their own subject: the KILL SWITCH.
// The guard sits between the switch and the fetch and FAILS CLOSED, so without this
// stub the "flag on restores the call path" test fails for the wrong reason: the
// guard refuses because there is no database in this suite, not because the switch
// blocked anything. The guard has its own suite (apolloCreditGuard.test.ts) which
// tests it properly, including that it refuses when the counter is unreadable.
jest.mock('../../services/apolloCreditGuard', () => ({
  claimApolloCall: jest.fn().mockResolvedValue({
    allowed: true, dailyCount: 1, perRunCount: 1,
  }),
}));

import {
  searchPeople,
  enrichPerson,
  requestPhoneReveal,
  getApolloQuota,
} from '../../services/apolloService';

describe('Apollo credit kill switch', () => {
  let fetchMock: jest.Mock;

  beforeEach(() => {
    fetchMock = jest.fn();
    (global as any).fetch = fetchMock;
    jest.spyOn(console, 'warn').mockImplementation(() => {});
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  describe('when disabled (APOLLO_ENABLED unset — default)', () => {
    beforeEach(() => {
      mockEnv.apolloEnabled = false;
    });

    it('searchPeople says the list import is off, not "nobody matches", and makes no network call', async () => {
      const result = await searchPeople({ q_person_title: ['CEO'], per_page: 25, page: 1 });
      expect(result).toEqual({
        people: [], total: 0, page: 1, per_page: 25,
        source_status: {
          available: false,
          reason: 'list_import_switched_off',
          message: 'source unavailable: list import switched off',
        },
      });
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('enrichPerson returns null and makes no network call', async () => {
      const result = await enrichPerson('someone@example.com');
      expect(result).toBeNull();
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('requestPhoneReveal resolves without a network call', async () => {
      await expect(requestPhoneReveal('test-key', 'person-123')).resolves.toBeUndefined();
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('getApolloQuota reports unavailable without a network call', async () => {
      const quota = await getApolloQuota();
      expect(quota.available).toBe(false);
      expect(quota.message).toMatch(/disabled/i);
      expect(fetchMock).not.toHaveBeenCalled();
    });
  });

  describe('when enabled (APOLLO_ENABLED=true)', () => {
    beforeEach(() => {
      mockEnv.apolloEnabled = true;
    });

    it('searchPeople hits the Apollo API (guard does not block)', async () => {
      fetchMock.mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({ people: [], total_entries: 0 }),
        text: async () => '',
      });
      await searchPeople({ q_person_title: ['CEO'], per_page: 1, page: 1 });
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(fetchMock.mock.calls[0][0]).toContain('/v1/mixed_people/api_search');
    });

    it('searchPeople with no matches returns a plain empty list with no unavailable status', async () => {
      fetchMock.mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({ people: [], total_entries: 0 }),
        text: async () => '',
      });
      const result = await searchPeople({ q_person_title: ['CEO'], per_page: 25, page: 1 });
      expect(result.people).toEqual([]);
      expect(result.total).toBe(0);
      expect(result).not.toHaveProperty('source_status');
    });

    it('searchPeople refused by the credit guard says the source is unavailable and makes no network call', async () => {
      const { claimApolloCall } = jest.requireMock('../../services/apolloCreditGuard');
      claimApolloCall.mockResolvedValueOnce({ allowed: false, reason: 'daily_ceiling', detail: '100/100' });
      const result = await searchPeople({ q_person_title: ['CEO'], per_page: 25, page: 1 });
      expect(result.people).toEqual([]);
      expect(result.source_status).toEqual({
        available: false,
        reason: 'credit_guard_refused',
        message: 'source unavailable: list import credit limit reached (daily_ceiling)',
      });
      expect(fetchMock).not.toHaveBeenCalled();
    });
  });
});
