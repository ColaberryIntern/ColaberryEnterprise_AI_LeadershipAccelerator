import { ghlContactUrlsForLeads, ghlContactUrlForOneLead } from '../ghlContactLinkBatch';

/**
 * These tests mock the two READ seams and let everything else run for real.
 *
 * `getSettingsByKeys` is mocked because it is the thing being counted: the whole point of this
 * module is that a page of leads costs the same number of settings reads as one lead. The
 * location precedence in `ghl/ghlCredentials.ts` is NOT mocked, so these cases exercise the real
 * rule, including the legacy-key fallback that is the only reason links work at all before a v2
 * token exists.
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
const CONTACT = '6NtBjNn8kjgKGMx5cIxc';

/** A LEGACY v1 key is a JWT; only the payload matters, so the signature is a placeholder. */
function keyFor(locationId: string): string {
  const b64 = Buffer.from(JSON.stringify({ location_id: locationId, version: 1 }), 'utf8').toString('base64');
  return `header.${b64}.signature`;
}

/**
 * Production as it stands on 2026-12-08: no v2 token anywhere, no v2 location anywhere, and both
 * accounts' locations knowable only from the legacy v1 keys still on file.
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
  ghl_v2_location_cora: '',
  ghl_api_key: keyFor(CORY),
  ghl_api_key_school_of_data_analytics: keyFor(SCHOOL),
  ghl_api_key_cora: keyFor(CORY),
};

function useSettings(overrides: Record<string, unknown> = {}) {
  const table = { ...PROD_TODAY, ...overrides };
  getSettingsByKeys.mockImplementation(async (keys: string[]) => {
    const out: Record<string, unknown> = {};
    for (const k of keys) out[k] = Object.prototype.hasOwnProperty.call(table, k) ? table[k] : null;
    return out;
  });
  getSetting.mockImplementation(async (k: string) => (Object.prototype.hasOwnProperty.call(table, k) ? table[k] : null));
}

beforeEach(() => {
  jest.clearAllMocks();
  useSettings();
  brandsForLeads.mockResolvedValue({ status: 'ok', brands: new Map() });
});

/**
 * THE INCIDENT THIS MODULE WAS BUILT FOR.
 *
 * On 2026-12-08 the `alumni` source group was repointed from the default account to School of
 * Data Analytics, while the 5,481 alumni contacts already written stayed in Agent Cory AI.
 * Resolving a link from the ROUTE would open School, and GoHighLevel answers a contact id that is
 * not in the requested location with an EMPTY record rather than an error. An operator checking
 * whether somebody was synced would conclude they were not, which is the exact question the link
 * exists to answer.
 */
describe('where someone IS beats where they would go', () => {
  it('uses the recorded sub-account even when the route now says otherwise', async () => {
    const urls = await ghlContactUrlsForLeads([
      { id: 1, source: 'ccpp_winback', ghl_contact_id: CONTACT, ghl_account_key: 'default' },
    ]);

    expect(urls.get(1)).toBe(`https://app.gohighlevel.com/v2/location/${CORY}/contacts/detail/${CONTACT}`);
    // The control that makes the assertion mean something: the ROUTE for this lead says School,
    // so a route-derived answer would have produced the school location here.
    expect(urls.get(1)).not.toContain(SCHOOL);
  });

  it('falls back to the route when no account was recorded', async () => {
    const urls = await ghlContactUrlsForLeads([
      { id: 2, source: 'ccpp_winback', ghl_contact_id: CONTACT, ghl_account_key: null },
    ]);
    expect(urls.get(2)).toContain(`/location/${SCHOOL}/`);
  });

  it('treats a blank recorded account as unrecorded rather than as an account named ""', async () => {
    const urls = await ghlContactUrlsForLeads([
      { id: 3, source: 'ccpp_winback', ghl_contact_id: CONTACT, ghl_account_key: '   ' },
    ]);
    expect(urls.get(3)).toContain(`/location/${SCHOOL}/`);
  });
});

/**
 * THE SECOND INCIDENT. Between the v2 deploy on 2026-12-07 and the Private Integration Tokens
 * being created, every server-resolved CRM link in the product silently disappeared, because the
 * link path resolved a full WRITE credential and refused when no token was on file. A URL is made
 * of a location and a contact id and needs no token at all.
 */
describe('a link does not need a write token', () => {
  it('resolves from the legacy key when no v2 token or location exists, which is production today', async () => {
    const urls = await ghlContactUrlsForLeads([
      { id: 10, source: 'open_house', ghl_contact_id: CONTACT },
    ]);
    expect(urls.get(10)).toBe(`https://app.gohighlevel.com/v2/location/${SCHOOL}/contacts/detail/${CONTACT}`);
  });

  it('never reads a token setting at all', async () => {
    await ghlContactUrlsForLeads([{ id: 11, source: 'open_house', ghl_contact_id: CONTACT }]);
    const asked = getSettingsByKeys.mock.calls.flatMap((c) => c[0] as string[]);
    expect(asked.length).toBeGreaterThan(0); // control: it did ask for something
    expect(asked.filter((k) => k.includes('ghl_v2_token'))).toEqual([]);
  });

  it('prefers an explicit v2 location over the legacy key once one is set', async () => {
    const EXPLICIT = 'ZZbtJmxoLwjf18lIvvVD';
    useSettings({ ghl_v2_location_school_of_data_analytics: EXPLICIT });
    const urls = await ghlContactUrlsForLeads([
      { id: 12, source: 'open_house', ghl_contact_id: CONTACT },
    ]);
    expect(urls.get(12)).toContain(`/location/${EXPLICIT}/`);
    expect(urls.get(12)).not.toContain(SCHOOL);
  });
});

/**
 * THE COST PROPERTY, which is the ticket's own success metric: the lead list endpoint must not
 * make more settings reads for 500 leads than for 1.
 */
describe('cost does not grow with the number of leads', () => {
  const lead = (id: number) => ({ id, source: 'open_house', ghl_contact_id: CONTACT });

  it('makes the same number of settings reads for 500 leads as for 1', async () => {
    await ghlContactUrlsForLeads([lead(1)]);
    const forOne = getSettingsByKeys.mock.calls.length;

    jest.clearAllMocks();
    useSettings();
    await ghlContactUrlsForLeads(Array.from({ length: 500 }, (_, i) => lead(i + 1)));
    const forFiveHundred = getSettingsByKeys.mock.calls.length;

    expect(forOne).toBeGreaterThan(0); // control: it really did read settings
    expect(forFiveHundred).toBe(forOne);
  });

  it('reads nothing at all when no lead has a usable contact id', async () => {
    const urls = await ghlContactUrlsForLeads([
      { id: 1, source: 'open_house', ghl_contact_id: null },
      { id: 2, source: 'open_house', ghl_contact_id: 'short' },
    ]);
    expect(getSettingsByKeys).not.toHaveBeenCalled();
    expect(urls.get(1)).toBeNull();
    expect(urls.get(2)).toBeNull();
  });

  it('asks for each account\'s location once however many leads share it', async () => {
    await ghlContactUrlsForLeads(Array.from({ length: 50 }, (_, i) => lead(i + 1)));
    const locationCalls = getSettingsByKeys.mock.calls
      .map((c) => c[0] as string[])
      .filter((keys) => keys.some((k) => k.startsWith('ghl_v2_location')));
    expect(locationCalls).toHaveLength(1);
    expect(locationCalls[0].filter((k) => k === 'ghl_v2_location_school_of_data_analytics')).toHaveLength(1);
  });

  it('does not touch the brand table while the brand map is empty', async () => {
    await ghlContactUrlsForLeads([lead(1)]);
    expect(brandsForLeads).not.toHaveBeenCalled();
  });

  it('reads every brand in ONE query once the brand map is filled', async () => {
    useSettings({ ghl_brand_routes: { 'colaberry-training': 'school_of_data_analytics' } });
    brandsForLeads.mockResolvedValue({ status: 'ok', brands: new Map([[1, 'colaberry-training']]) });

    await ghlContactUrlsForLeads(Array.from({ length: 200 }, (_, i) => lead(i + 1)));
    expect(brandsForLeads).toHaveBeenCalledTimes(1);
    expect((brandsForLeads.mock.calls[0][0] as number[]).length).toBe(200);
  });
});

describe('brand wins over source, exactly as the sync resolves it', () => {
  beforeEach(() => useSettings({ ghl_brand_routes: { 'colaberry-training': 'school_of_data_analytics' } }));

  it('routes by brand when the lead has one that is named in the map', async () => {
    brandsForLeads.mockResolvedValue({ status: 'ok', brands: new Map([[7, 'colaberry-training']]) });
    const urls = await ghlContactUrlsForLeads([{ id: 7, source: 'apollo', ghl_contact_id: CONTACT }]);
    // control: by SOURCE this lead is apollo -> cora, so a source answer would be the cory location
    expect(urls.get(7)).toContain(`/location/${SCHOOL}/`);
  });

  it('falls through to the source map for a brand that is not named', async () => {
    brandsForLeads.mockResolvedValue({ status: 'ok', brands: new Map([[8, 'refactored']]) });
    const urls = await ghlContactUrlsForLeads([{ id: 8, source: 'apollo', ghl_contact_id: CONTACT }]);
    expect(urls.get(8)).toContain(`/location/${CORY}/`);
  });

  /**
   * A failed brand read is not an absent brand. Treating it as one would quietly hand the lead to
   * the source-group fallback, which is the mistake the routing layer itself refuses to make.
   */
  it('withholds every link when the brand table cannot be read', async () => {
    brandsForLeads.mockResolvedValue({ status: 'unreadable', error: 'connection lost' });
    const urls = await ghlContactUrlsForLeads([{ id: 9, source: 'apollo', ghl_contact_id: CONTACT }]);
    expect(urls.get(9)).toBeNull();
  });

  it('does not consult the brand table for a lead whose account was recorded', async () => {
    await ghlContactUrlsForLeads([
      { id: 20, source: 'apollo', ghl_contact_id: CONTACT, ghl_account_key: 'default' },
    ]);
    expect(brandsForLeads).toHaveBeenCalledWith([]);
  });
});

describe('what it refuses to link to', () => {
  it('returns an entry for every lead asked about, so a caller can tell null from missing', async () => {
    const urls = await ghlContactUrlsForLeads([
      { id: 1, source: 'open_house', ghl_contact_id: CONTACT },
      { id: 2, source: 'open_house', ghl_contact_id: null },
    ]);
    expect([...urls.keys()].sort()).toEqual([1, 2]);
    expect(urls.get(2)).toBeNull();
  });

  it('never interpolates a contact id that is not shaped like one', async () => {
    const urls = await ghlContactUrlsForLeads([
      { id: 1, source: 'open_house', ghl_contact_id: '../../../settings' },
      { id: 2, source: 'open_house', ghl_contact_id: 'short' },
    ]);
    expect(urls.get(1)).toBeNull();
    expect(urls.get(2)).toBeNull();
  });

  it('withholds a link for an account whose location cannot be established', async () => {
    useSettings({ ghl_api_key_school_of_data_analytics: '', ghl_v2_location_school_of_data_analytics: '' });
    const urls = await ghlContactUrlsForLeads([{ id: 1, source: 'open_house', ghl_contact_id: CONTACT }]);
    expect(urls.get(1)).toBeNull();
  });

  /**
   * An explicit location that is PRESENT but malformed must not fall back to the legacy key: an
   * operator who typed a location meant that account, and quietly using a different one would
   * send them to a sub-account nobody chose.
   */
  it('withholds rather than falling back when an explicit location is malformed', async () => {
    useSettings({ ghl_v2_location_school_of_data_analytics: '../../evil' });
    const urls = await ghlContactUrlsForLeads([{ id: 1, source: 'open_house', ghl_contact_id: CONTACT }]);
    expect(urls.get(1)).toBeNull();
  });

  it('withholds every link when a route map is present but unreadable', async () => {
    useSettings({ ghl_account_routes: 'not json at all' });
    const urls = await ghlContactUrlsForLeads([{ id: 1, source: 'open_house', ghl_contact_id: CONTACT }]);
    expect(urls.get(1)).toBeNull();
  });

  it('still links a RECORDED lead when the route map is unreadable, because it consults no map', async () => {
    useSettings({ ghl_account_routes: 'not json at all' });
    const urls = await ghlContactUrlsForLeads([
      { id: 1, source: 'open_house', ghl_contact_id: CONTACT, ghl_account_key: 'default' },
    ]);
    expect(urls.get(1)).toContain(`/location/${CORY}/`);
  });

  it('never throws a lead list over, whatever the settings layer does', async () => {
    getSettingsByKeys.mockRejectedValue(new Error('database is gone'));
    const urls = await ghlContactUrlsForLeads([{ id: 1, source: 'open_house', ghl_contact_id: CONTACT }]);
    expect(urls.get(1)).toBeNull();
  });
});

describe('the single-lead convenience form', () => {
  it('gives the same answer the batch form gives', async () => {
    const lead = { id: 5, source: 'open_house', ghl_contact_id: CONTACT };
    expect(await ghlContactUrlForOneLead(lead)).toBe((await ghlContactUrlsForLeads([lead])).get(5));
  });

  it('returns null rather than undefined for a lead it cannot place', async () => {
    expect(await ghlContactUrlForOneLead({ id: 6, source: 'open_house', ghl_contact_id: null })).toBeNull();
  });
});

it('BE7.2: a Monday build lead links into the Open House account, which production has no separate entry for', async () => {
  useSettings();
  const urls = await ghlContactUrlsForLeads([{ id: 1, source: 'monday_build', ghl_contact_id: CONTACT }]);
  expect([...(urls as Map<number, string | null>).values()][0]).toContain(SCHOOL);
});
