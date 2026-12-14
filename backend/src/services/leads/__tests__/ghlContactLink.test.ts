import { locationIdFromApiKey, ghlContactUrl, ghlContactUrlForLead } from '../ghlContactLink';

/**
 * A link to the WRONG sub-account is worse than no link.
 *
 * GHL answers a contact id that is not in the requested location with an empty record rather than
 * an error, so a wrong link does not look broken - it looks like the person is not in the CRM.
 * An operator checking whether somebody was synced would conclude they were not, which is the
 * exact question this link exists to answer. So every "we cannot say" path below returns null,
 * and the UI shows nothing.
 *
 * ──────────────────────────────────────────────────────────────────────────────────────────
 * WHAT THESE TESTS MOCK, AND WHY IT CHANGED ON 2026-12-10.
 *
 * This file mocked `ghlAccountRouting`'s `resolveGhlAccountForSource` / `resolveGhlAccountForLead`
 * and asserted against a fabricated route object. `ghlContactLink.ts` no longer calls them: the
 * precedence now lives in one place (`ghlContactLinkBatch.ts`) so the single-lead and list
 * answers cannot drift apart, and it reads the route maps itself.
 *
 * So these tests now mock the two READ seams - the settings reads and the brand lookup - and let
 * the real location precedence in `ghl/ghlCredentials.ts` run. That is a deliberate upgrade, not
 * a convenience: a fabricated `ready` route could not have caught the write-token regression
 * below, because it asserted a shape this layer was not actually being given in production.
 *
 * Every case this file pinned before is still pinned, including all five from commit 35d05410a's
 * "a link for an account that has no v2 token yet" block, re-expressed against the real seam.
 */
const getSettingsByKeys = jest.fn();
const getSetting = jest.fn();
jest.mock('../../settingsService', () => ({
  getSettingsByKeys: (...a: unknown[]) => getSettingsByKeys(...a),
  getSetting: (...a: unknown[]) => getSetting(...a),
}));

const brandsForLeads = jest.fn();
const brandForLead = jest.fn();
jest.mock('../../ghl/brandForLead', () => ({
  brandsForLeads: (...a: unknown[]) => brandsForLeads(...a),
  brandForLead: (...a: unknown[]) => brandForLead(...a),
}));

const SCHOOL = 'ttBtJmxoLwjf18lIvvVD';
const CORY = 'JFWwp8q7l6T12NWTIOKG';
const OTHER = 'zzQqWwEe11RrTtYyUuIi';
const CONTACT = '6NtBjNn8kjgKGMx5cIxc';
const TOKEN_SENTINEL = 'pit-token-never-in-a-url';

/** A LEGACY v1 key is a JWT; only the payload matters here, so the signature is a placeholder. */
function keyFor(payload: Record<string, unknown>): string {
  const b64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64');
  return `header.${b64}.signature`;
}

/**
 * Production as it stood on 2026-12-10: no v2 location on any account, both locations knowable
 * only from the legacy v1 keys still on file, and the brand layer off.
 *
 * A v2 token IS present here for one account, purely so the "never in a url" test has something
 * real to look for. It is never read by this path, which is the point of that test.
 */
const PROD_TODAY: Record<string, unknown> = {
  ghl_brand_routes: {},
  ghl_account_routes: {
    alumni: 'school_of_data_analytics',
    open_house: 'school_of_data_analytics',
    training_colaberry: 'school_of_data_analytics',
    apollo: 'cora',
  },
  ghl_v2_location: '',
  ghl_v2_location_school_of_data_analytics: '',
  ghl_v2_token_school_of_data_analytics: TOKEN_SENTINEL,
  ghl_api_key: keyFor({ location_id: CORY, version: 1 }),
  ghl_api_key_school_of_data_analytics: keyFor({ location_id: SCHOOL, version: 1 }),
};

function useSettings(overrides: Record<string, unknown> = {}) {
  const table = { ...PROD_TODAY, ...overrides };
  const read = (k: string) => (Object.prototype.hasOwnProperty.call(table, k) ? table[k] : null);
  getSettingsByKeys.mockImplementation(async (keys: string[]) => {
    const out: Record<string, unknown> = {};
    for (const k of keys) out[k] = read(k);
    return out;
  });
  getSetting.mockImplementation(async (k: string) => read(k));
}

beforeEach(() => {
  jest.clearAllMocks();
  useSettings();
  brandsForLeads.mockResolvedValue({ status: 'ok', brands: new Map() });
});

describe('reading the location out of a LEGACY key, which is now the provisioning fallback', () => {
  it('returns the location the key is scoped to', () => {
    expect(locationIdFromApiKey(keyFor({ location_id: SCHOOL, version: 1 }))).toBe(SCHOOL);
  });

  it('returns null rather than a guess for anything unreadable', () => {
    for (const bad of [null, undefined, '', 'not-a-jwt', 'only.two', keyFor({ version: 1 })]) {
      expect(locationIdFromApiKey(bad as string)).toBeNull();
    }
  });

  it('rejects a location that is not shaped like an id', () => {
    // A payload claiming something odd must not be interpolated into a URL.
    expect(locationIdFromApiKey(keyFor({ location_id: '../../evil' }))).toBeNull();
    expect(locationIdFromApiKey(keyFor({ location_id: 42 }))).toBeNull();
  });
});

describe('the contact URL follows the routing, not a hardcoded account', () => {
  it('points a training lead at the school location', async () => {
    const url = await ghlContactUrl('free_signup', CONTACT);
    expect(url).toBe(`https://app.gohighlevel.com/v2/location/${SCHOOL}/contacts/detail/${CONTACT}`);
  });

  it('points another brand at the default location', async () => {
    // `website` is in no group the routes map names, so it falls to the default account - the
    // same fallback `parseRoutes` documents for an absent group.
    const url = await ghlContactUrl('website', CONTACT);
    expect(url).toContain(`/location/${CORY}/`);
    expect(url).not.toContain(SCHOOL);
  });

  it('answers from the source, so the SAME contact id can resolve to two locations', async () => {
    // This is the assertion a hardcoded location fails. The six frontend files this change
    // replaced all built the URL from one constant, which is why a training lead and a B2B lead
    // both opened Agent Cory AI.
    const training = await ghlContactUrl('free_signup', CONTACT);
    const b2b = await ghlContactUrl('website', CONTACT);

    expect(training).toContain(`/location/${SCHOOL}/`);
    expect(b2b).toContain(`/location/${CORY}/`);
    expect(training).not.toBe(b2b);
  });
});

/**
 * A LINK NEEDS A LOCATION, NOT A WRITE TOKEN (2026-12-10).
 *
 * Carried over from commit 35d05410a, re-expressed against the real settings seam. Production had
 * no v2 token on 2026-12-09 and the Explorer ranking feed lost every `ghl_url`, taking all 47
 * people off Rose's call list. The contacts were still in GHL, in the sub-account the legacy key
 * names, so the link is built from that location. `PROD_TODAY` carries no v2 token for the school
 * or default account, so every case here fails the moment anybody reintroduces that gate.
 */
describe('a link for an account that has no v2 token yet', () => {
  it('links a routed account by its own location', async () => {
    expect(await ghlContactUrl('free_signup', CONTACT)).toContain(`/location/${SCHOOL}/`);
  });

  it('links the default account by the default location', async () => {
    expect(await ghlContactUrl('website', CONTACT)).toContain(`/location/${CORY}/`);
  });

  it('an EXPLICIT v2 location wins over the legacy key, so a provisioned account is unaffected', async () => {
    useSettings({ ghl_v2_location_school_of_data_analytics: OTHER });
    const url = await ghlContactUrl('free_signup', CONTACT);
    expect(url).toContain(`/location/${OTHER}/`);
    // Control: the legacy key still names SCHOOL in the same table, so this proves precedence
    // rather than the legacy key simply being absent.
    expect(url).not.toContain(SCHOOL);
  });

  it('still refuses a contact id that is not shaped like one', async () => {
    expect(await ghlContactUrl('free_signup', '../../../settings')).toBeNull();
    expect(await ghlContactUrl('free_signup', 'short')).toBeNull();
  });

  it('is the same answer on a second call (pure read, nothing written)', async () => {
    const first = await ghlContactUrl('free_signup', CONTACT);
    const second = await ghlContactUrl('free_signup', CONTACT);
    expect(second).toBe(first);
    expect(first).toContain(`/location/${SCHOOL}/`);
  });
});

describe('what it refuses to link to', () => {
  it('no contact id means no link - the person was never synced', async () => {
    expect(await ghlContactUrl('free_signup', null)).toBeNull();
    expect(await ghlContactUrl('free_signup', '')).toBeNull();
  });

  it('an account with no token AND no establishable location means no link', async () => {
    useSettings({ ghl_api_key_school_of_data_analytics: null });
    expect(await ghlContactUrl('free_signup', CONTACT)).toBeNull();

    // The control that makes that assertion mean something: the default account still has a
    // readable location in the same table, so this is a per-account refusal, not a dead path.
    expect(await ghlContactUrl('website', CONTACT)).toContain(`/location/${CORY}/`);
  });

  it('routing that cannot be read means no link: we do not know which account', async () => {
    useSettings({ ghl_account_routes: 'not-json-and-not-an-object' });
    expect(await ghlContactUrl('free_signup', CONTACT)).toBeNull();
  });

  it('never interpolates a contact id that is not shaped like one', async () => {
    expect(await ghlContactUrl('free_signup', '../../../settings')).toBeNull();
    expect(await ghlContactUrl('free_signup', 'short')).toBeNull();
  });

  it('does not put the credential anywhere in the url', async () => {
    const url = await ghlContactUrl('free_signup', CONTACT);
    expect(url).toContain(`/location/${SCHOOL}/`);
    expect(url).not.toContain(TOKEN_SENTINEL);
  });
});

/**
 * The lead-aware link, and why it exists.
 *
 * A source string cannot consult the lead's brand, nor the sub-account the contact was actually
 * written to, so the source-only answer can disagree with where the contact really is. A link
 * that disagrees with the write is the dead end this whole module exists to prevent, so wherever
 * the lead id is to hand the caller should use this.
 */
describe('the lead-aware contact URL', () => {
  it('uses the same brand-first routing the sync used', async () => {
    useSettings({ ghl_brand_routes: { 'colaberry-training': 'school_of_data_analytics' } });
    brandsForLeads.mockResolvedValue({ status: 'ok', brands: new Map([[4242, 'colaberry-training']]) });

    const url = await ghlContactUrlForLead({ id: 4242, source: 'website', ghl_contact_id: CONTACT });

    expect(brandsForLeads).toHaveBeenCalledWith([4242]);
    // Control: `website` routes to the DEFAULT account, so a source-only answer would have given
    // the Agent Cory location here. The school location can only have come from the brand.
    expect(url).toBe(`https://app.gohighlevel.com/v2/location/${SCHOOL}/contacts/detail/${CONTACT}`);
  });

  /**
   * ADDED 2026-12-10. `leads.ghl_account_key` records the sub-account a contact was written to,
   * and it beats the routing map, because routing policy moves and a contact does not. When the
   * `alumni` group was repointed to School of Data Analytics on 2026-12-08, the 5,481 contacts
   * already written stayed in Agent Cory AI - including 90 rows of the Explorer feed.
   */
  it('uses the recorded sub-account over the current route', async () => {
    const url = await ghlContactUrlForLead({
      id: 7, source: 'ccpp_winback', ghl_contact_id: CONTACT, ghl_account_key: 'default',
    });

    // The route for `ccpp_winback` says School, so this is the recorded fact winning.
    expect(url).toContain(`/location/${CORY}/`);
    expect(brandsForLeads).not.toHaveBeenCalled();
  });

  it('withholds a link when the brand layer cannot be read', async () => {
    useSettings({ ghl_brand_routes: { 'colaberry-training': 'school_of_data_analytics' } });
    brandsForLeads.mockResolvedValue({ status: 'unreadable', error: 'relation does not exist' });

    expect(await ghlContactUrlForLead({
      id: 1, source: 'website', ghl_contact_id: CONTACT,
    })).toBeNull();
  });

  it('no contact id means no link', async () => {
    expect(await ghlContactUrlForLead({ id: 1, source: 'website', ghl_contact_id: null })).toBeNull();
  });

  /**
   * A broken CRM link must never take out the page it is attached to. The routing-mocked version
   * of this file could not assert this: with routing mocked there was nothing left to throw.
   */
  it('returns null rather than throwing when the settings read fails', async () => {
    getSettingsByKeys.mockRejectedValue(new Error('connection terminated'));
    const spy = jest.spyOn(console, 'error').mockImplementation(() => {});

    expect(await ghlContactUrlForLead({ id: 1, source: 'website', ghl_contact_id: CONTACT })).toBeNull();
    expect(spy).toHaveBeenCalled();
    spy.mockRestore();
  });
});
