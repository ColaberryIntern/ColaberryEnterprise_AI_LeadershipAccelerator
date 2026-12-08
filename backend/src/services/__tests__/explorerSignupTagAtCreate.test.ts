/**
 * The Explorer sign-up tag, and the gap it closes.
 *
 * GHL's "Contact Created" workflow routes every new contact with a phone number
 * into Cora's outbound AI calling, and it reads tags AT TRIGGER TIME. Measured by
 * Kes Delele on 2026-11-21 against 100 Explorer sign-ups with a phone number:
 * Cora had called all of them, first call within 11 hours of account creation for
 * the 87 with an account date, and 3 were ever reached.
 *
 * Before this change `createContact` sent an Explorer sign-up with NO `tags` key
 * at all, because it only set tags when an interest group was supplied and the
 * Explorer path supplies none. Every tag arrived in a separate follow-up request.
 * So the contact was bare at exactly the moment the workflow looked at it.
 *
 * The first test below is the one that matters: the tag has to be ON THE CREATE
 * PAYLOAD. A test that only asserted the tag eventually lands would pass against
 * the broken version.
 */
// API v2 (Dec 7): a credential is a PAIR, so these are keyed rather than a blanket value.
// A blanket value would also have answered `ghl_v2_version`, quietly sending a nonsense
// Version header that the real API rejects with a 400.
const settings: Record<string, unknown> = {
  ghl_v2_token: 'test-ghl-token',
  ghl_v2_location: 'test-ghl-location',
  ghl_account_routes: '{}',
};

jest.mock('../settingsService', () => ({
  getSetting: jest.fn(async (key: string) => settings[key]),
  getTestOverrides: jest.fn().mockResolvedValue({ enabled: false }),
}));
jest.mock('../activityService', () => ({ logActivity: jest.fn().mockResolvedValue(undefined) }));
jest.mock('../aiEventService', () => ({ emitAiEvent: jest.fn().mockResolvedValue(undefined) }));

import { createContact } from '../ghlService';
import {
  AI_EXPLORER_TAG,
  EXPLORER_SIGNUP_TAGS,
  sanitizeTag,
  tagsNeedingTheirOwnRequest,
} from '../leads/explorerSignupTag';
import { provenanceTagsFor } from '../leads/ghlProvenanceTags';

const PERSON = { name: 'Dana Okafor', email: 'dana@example.com', phone: '+15551234567' };

/**
 * API v2 (Dec 7): a credential is a PAIR, token plus locationId, because a Private
 * Integration Token declares no location of its own. This replaces the bare key string
 * these tests used to pass.
 */
const TEST_CREDENTIAL = {
  token: 'test-ghl-token',
  locationId: 'test-ghl-location',
  accountKey: 'default',
};

/** The body we actually sent to GHL, parsed. */
function sentPayload(mockFetch: jest.Mock): any {
  return JSON.parse(mockFetch.mock.calls[0][1].body);
}

function mockCreateOk(): jest.Mock {
  const m = jest.fn().mockResolvedValue({
    ok: true,
    status: 201,
    json: async () => ({ contact: { id: 'ghl-contact-1' } }),
    // v2 transport reads text() then parses, so json() alone yields an empty body.
    text: async () => JSON.stringify({ contact: { id: 'ghl-contact-1' } }),
  });
  global.fetch = m as any;
  return m;
}

describe('an Explorer sign-up is tagged on the create call itself', () => {
  const originalFetch = global.fetch;
  afterEach(() => {
    global.fetch = originalFetch;
    jest.restoreAllMocks();
  });

  it('puts ai-explorer on the CREATE payload, not in a later request', async () => {
    const mockFetch = mockCreateOk();

    await createContact(PERSON, undefined, TEST_CREDENTIAL, EXPLORER_SIGNUP_TAGS);

    // One request. The tag is in it. That is the whole point: there is no second
    // request for the workflow to race.
    expect(mockFetch).toHaveBeenCalledTimes(1);
    expect(sentPayload(mockFetch).tags).toEqual([AI_EXPLORER_TAG]);
  });

  it('does NOT write a custom field for a classification tag', async () => {
    const mockFetch = mockCreateOk();

    await createContact(PERSON, undefined, TEST_CREDENTIAL, EXPLORER_SIGNUP_TAGS);

    // A GHL custom field must exist in the destination sub-account before anything
    // can be written to it, and writing to one that does not exist fails quietly.
    // Only an interest group may carry a custom field.
    // v2 names this `customFields` (an array), not v1's `customField` (an object). Both are
    // asserted absent so this test cannot pass vacuously if the shape moves again.
    expect(sentPayload(mockFetch).customFields).toBeUndefined();
    expect(sentPayload(mockFetch).customField).toBeUndefined();
  });
});

describe('every other caller behaves exactly as it did before', () => {
  const originalFetch = global.fetch;
  afterEach(() => {
    global.fetch = originalFetch;
    jest.restoreAllMocks();
  });

  it('no interest group and no tags sends no tags key at all', async () => {
    const mockFetch = mockCreateOk();

    await createContact(PERSON, undefined, TEST_CREDENTIAL);

    // Seven of the nine sync call sites are like this - Apollo, CSV import, admin
    // created leads. An empty array here instead of an absent key would be a
    // behaviour change smuggled in beside the one we meant.
    expect(sentPayload(mockFetch)).not.toHaveProperty('tags');
  });

  it('an interest group alone still sets both the tag and the custom field', async () => {
    const mockFetch = mockCreateOk();

    await createContact(PERSON, 'voice_call', TEST_CREDENTIAL);

    const body = sentPayload(mockFetch);
    expect(body.tags).toEqual(['voice_call']);
    // v2 write shape: [{ key, fieldValue }], not v1's { interestgroup: 'voice_call' }.
    expect(body.customFields).toEqual([{ key: 'interestgroup', fieldValue: 'voice_call' }]);
  });

  it('an interest group AND a classification tag send both, deduped, with one custom field', async () => {
    const mockFetch = mockCreateOk();

    await createContact(PERSON, 'voice_call', TEST_CREDENTIAL, EXPLORER_SIGNUP_TAGS);

    const body = sentPayload(mockFetch);
    expect(body.tags).toEqual(['voice_call', AI_EXPLORER_TAG]);
    // v2 write shape: [{ key, fieldValue }], not v1's { interestgroup: 'voice_call' }.
    expect(body.customFields).toEqual([{ key: 'interestgroup', fieldValue: 'voice_call' }]);
  });

  it('a repeated tag is sent once', async () => {
    const mockFetch = mockCreateOk();

    await createContact(PERSON, AI_EXPLORER_TAG, TEST_CREDENTIAL, EXPLORER_SIGNUP_TAGS);

    expect(sentPayload(mockFetch).tags).toEqual([AI_EXPLORER_TAG]);
  });
});

describe('a returning person, whose contact already exists, is tagged too', () => {
  // This is the group Kes's request did not cover and the one most at risk. Both
  // sign-up doors use Lead.findOrCreate keyed on email, so someone already in the
  // system as an apollo or ccpp_winback lead keeps that old source when they sign
  // up for the free class. Their GHL contact already exists, so the create branch
  // never runs for them. They have also been in the dialer longest.

  it('applies the classification tag when the contact was MATCHED, not created', () => {
    const tags = tagsNeedingTheirOwnRequest(['src-apollo'], EXPLORER_SIGNUP_TAGS, false);
    expect(tags).toContain(AI_EXPLORER_TAG);
    expect(tags).toContain('src-apollo');
  });

  it('does NOT repeat the tag when the contact was just created', () => {
    // It is already on the create payload. A second request would be wasted and
    // would make the create-path test pass for the wrong reason.
    const tags = tagsNeedingTheirOwnRequest(['src-free_signup'], EXPLORER_SIGNUP_TAGS, true);
    expect(tags).not.toContain(AI_EXPLORER_TAG);
    expect(tags).toEqual(['src-free_signup']);
  });

  it('leaves every other caller untouched, created or matched', () => {
    expect(tagsNeedingTheirOwnRequest(['src-apollo'], undefined, false)).toEqual(['src-apollo']);
    expect(tagsNeedingTheirOwnRequest(['src-apollo'], undefined, true)).toEqual(['src-apollo']);
  });

  it('sends a tag once even when provenance and classification agree', () => {
    const tags = tagsNeedingTheirOwnRequest([AI_EXPLORER_TAG], EXPLORER_SIGNUP_TAGS, false);
    expect(tags).toEqual([AI_EXPLORER_TAG]);
  });
});

describe('the tag is one this codebase can actually write', () => {
  it('survives the provenance cleaner unchanged', () => {
    // Kes chose the hyphenated spelling because `clean()` maps every character
    // outside [a-z0-9._-] to a hyphen, so a space-separated tag is not
    // constructible here. This pins that the agreed string round-trips.
    // provenanceTagsFor returns brand first, then source, so pick the src- entry
    // rather than destructuring position 0.
    const tags = provenanceTagsFor({ source: AI_EXPLORER_TAG });
    expect(tags).toContain(`src-${AI_EXPLORER_TAG}`);
  });

  it('is lower case and carries no whitespace', () => {
    expect(AI_EXPLORER_TAG).toBe(AI_EXPLORER_TAG.toLowerCase());
    expect(AI_EXPLORER_TAG).not.toMatch(/\s/);
  });

  // The module used to claim that `clean()` made a spaced tag impossible here.
  // It did not: `clean()` is private to ghlProvenanceTags and runs only on
  // provenance tags, never on this constant or on `createTags`. The claim was
  // repeated to Kes on 2026-11-24 as a reason to trust the hyphen. These pin the
  // guarantee that now actually exists.
  it('is normalised at definition, not merely well typed by hand', () => {
    expect(AI_EXPLORER_TAG).toBe(sanitizeTag('ai-explorer'));
  });

  it('turns a spaced tag into a hyphenated one', () => {
    expect(sanitizeTag('ai explorer')).toBe('ai-explorer');
    expect(sanitizeTag('  AI   Explorer  ')).toBe('ai-explorer');
  });

  it('refuses a tag that normalises to nothing, instead of writing an empty tag', () => {
    // A classification tag is a fixed string this module owns. One that cannot
    // survive normalisation is a mistake in the literal, and should be loud.
    expect(() => sanitizeTag('   ')).toThrow();
    expect(() => sanitizeTag('!!!')).toThrow();
  });

  it('keeps a tag short enough to read in the GHL tag list', () => {
    expect(sanitizeTag('a'.repeat(80))).toHaveLength(48);
  });
});
