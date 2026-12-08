/**
 * The gap the existing sign-up tag tests could not see.
 *
 * `tagsNeedingTheirOwnRequest` was written for the matched case and its own
 * docblock says that case "is the one that matters", because a returning person
 * has been in the dialer longest. Every test of it passed. But it was only
 * reachable from the BOTTOM of `syncLeadToGhl`, and a lead that already carries a
 * `ghl_contact_id` takes an early return near the top, which applied provenance
 * tags and returned. So the highest-risk group silently never got `ai-explorer`,
 * and no test noticed because they all call the helper directly.
 *
 * Measured 2026-11-27: 958 of 1,276 Explorer leads already carry a
 * `ghl_contact_id`, so that branch is the common case, not the edge. From the GHL
 * side Kes counted 39 contacts created through our sign-up path since
 * 2026-11-23, of which only 12 carried the tag.
 *
 * These tests go through `syncLeadToGhl`. A test that calls the helper instead
 * passes against the broken version, which is exactly what happened.
 */
const settings: Record<string, unknown> = {
  ghl_enabled: true,
  ghl_account_routes: '{}',
  // API v2 (Dec 7): a credential is a PAIR. A token alone resolves to nothing, because a
  // Private Integration Token declares no location of its own.
  ghl_v2_token: 'test-ghl-token',
  ghl_v2_location: 'test-ghl-location',
};

jest.mock('../settingsService', () => ({
  getSetting: jest.fn(async (key: string) => settings[key]),
  getTestOverrides: jest.fn().mockResolvedValue({ enabled: false }),
}));
jest.mock('../activityService', () => ({ logActivity: jest.fn().mockResolvedValue(undefined) }));
jest.mock('../aiEventService', () => ({ emitAiEvent: jest.fn().mockResolvedValue(undefined) }));

import { syncLeadToGhl } from '../ghlService';
import { AI_EXPLORER_TAG, EXPLORER_SIGNUP_TAGS } from '../leads/explorerSignupTag';

const LINKED_LEAD = {
  id: 42,
  email: 'returning@example.com',
  first_name: 'Dana',
  last_name: 'Okafor',
  phone: '+15551234567',
  source: 'open_house',
  // The whole point: this contact already exists in GHL.
  ghl_contact_id: 'ghl-existing-1',
} as any;

/** Every tag this run asked GHL to apply, in order. */
function tagsApplied(mockFetch: jest.Mock): string[] {
  return mockFetch.mock.calls
    .filter(([url]) => String(url).includes('/tags'))
    .flatMap(([, init]) => JSON.parse(init.body).tags as string[]);
}

function mockOk(): jest.Mock {
  // v2 transport reads text() then parses, so a stub that only offers json() returns no body.
  const m = jest.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({}), text: async () => '{}' });
  global.fetch = m as any;
  return m;
}

describe('a lead already linked to a GHL contact', () => {
  const originalFetch = global.fetch;
  afterEach(() => {
    global.fetch = originalFetch;
    jest.clearAllMocks();
  });

  it('IS given the Explorer sign-up tag', async () => {
    const mockFetch = mockOk();

    await syncLeadToGhl(LINKED_LEAD, undefined, false, false, EXPLORER_SIGNUP_TAGS);

    expect(tagsApplied(mockFetch)).toContain(AI_EXPLORER_TAG);
  });

  it('still gets its provenance tags, which this branch always applied', async () => {
    const mockFetch = mockOk();

    await syncLeadToGhl(LINKED_LEAD, undefined, false, false, EXPLORER_SIGNUP_TAGS);

    // Proves the fix ADDED the classification tag rather than replacing the
    // provenance ones, which would have been a silent regression of its own.
    expect(tagsApplied(mockFetch)).toContain('src-open_house');
  });

  it('applies each tag exactly once', async () => {
    const mockFetch = mockOk();

    await syncLeadToGhl(LINKED_LEAD, undefined, false, false, EXPLORER_SIGNUP_TAGS);

    const applied = tagsApplied(mockFetch);
    expect(applied.length).toBe(new Set(applied).size);
  });

  it('creates no contact, because one already exists', async () => {
    const mockFetch = mockOk();

    await syncLeadToGhl(LINKED_LEAD, undefined, false, false, EXPLORER_SIGNUP_TAGS);

    const created = mockFetch.mock.calls.filter(
      ([url, init]) => String(url).endsWith('/contacts/') && init?.method === 'POST',
    );
    expect(created).toHaveLength(0);
  });

  it('leaves a caller that passes no classification tags exactly as it was', async () => {
    const mockFetch = mockOk();

    await syncLeadToGhl(LINKED_LEAD, undefined, false, false, undefined);

    // Every other caller of this function passes nothing, and must be unchanged.
    expect(tagsApplied(mockFetch)).not.toContain(AI_EXPLORER_TAG);
    expect(tagsApplied(mockFetch)).toContain('src-open_house');
  });

  it('is idempotent: a second sync asks for the same tags, which GHL treats as no change', async () => {
    const first = mockOk();
    await syncLeadToGhl(LINKED_LEAD, undefined, false, false, EXPLORER_SIGNUP_TAGS);
    const firstTags = tagsApplied(first);

    const second = mockOk();
    await syncLeadToGhl(LINKED_LEAD, undefined, false, false, EXPLORER_SIGNUP_TAGS);

    expect(tagsApplied(second)).toEqual(firstTags);
  });

  it('does not abandon the remaining tags when one tag request fails', async () => {
    // We apply one tag per request, so one failure must not cost the others, least of all
    // ai-explorer. (v2 does accept a tags array, but this code path still sends them singly
    // so a rejected tag cannot take the rest down with it.)
    const m = jest.fn()
      .mockRejectedValueOnce(new Error('upstream 500'))
      .mockResolvedValue({ ok: true, status: 200, json: async () => ({}), text: async () => '{}' });
    global.fetch = m as any;
    jest.spyOn(console, 'error').mockImplementation(() => {});

    await syncLeadToGhl(LINKED_LEAD, undefined, false, false, EXPLORER_SIGNUP_TAGS);

    expect(tagsApplied(m)).toContain(AI_EXPLORER_TAG);
  });
});
