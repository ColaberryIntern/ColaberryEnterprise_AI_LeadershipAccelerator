/**
 * Brand-first GHL routing: the layer that lets several brands share one platform safely.
 *
 * THE REQUIREMENT (Ali, 2026-12-07): "We can have 5+ brands in Agent Cory AI and they all need
 * to live and play together safely", with Colaberry Training kept in its own account.
 *
 * WHY THE OLD LAYER COULD NOT DO THAT. Routing keyed off the lead's source GROUP, which
 * `leads/leadSourceGroups.ts` states in its own header is "a presentation grouping, NOT an
 * access boundary". Measured on 2026-12-07, source does not determine brand: `website` and
 * `open_house` each carry two brands, and the 21,528 `ccpp_winback`/`ccpp_alumni` leads are
 * training-audience people routing to Agent Cory AI, the B2B dialer. That is the inversion the
 * brand layer exists to fix.
 *
 * THE TWO PROPERTIES THESE TESTS PIN:
 *   1. ADDITIVE. With no brand map configured, routing is byte-for-byte what it was before.
 *      That is what makes the change reversible: delete the setting, nothing moves.
 *   2. FAIL CLOSED. A brand read that FAILS withholds. It must never look like "no brand" and
 *      fall through to the source map, because for a training lead that means the dialer.
 */
const mockGetSetting = jest.fn();
jest.mock('../../services/settingsService', () => ({
  getSetting: (k: string) => mockGetSetting(k),
}));

const mockBrandForLead = jest.fn();
jest.mock('../../services/ghl/brandForLead', () => ({
  brandForLead: (...a: unknown[]) => mockBrandForLead(...a),
}));

import {
  resolveGhlAccountForLead,
  ROUTES_SETTING,
  BRAND_ROUTES_SETTING,
  DEFAULT_ACCOUNT,
} from '../../services/leads/ghlAccountRouting';
import { v2TokenSettingFor, v2LocationSettingFor } from '../../services/ghl/ghlCredentials';

const CORY = 'JFWwp8q7l6T12NWTIOKG';
const SCHOOL = 'ttBtJmxoLwjf18lIvvVD';

function settings(map: Record<string, unknown>) {
  mockGetSetting.mockImplementation((k: string) => Promise.resolve(map[k]));
}

function provisioned(accountKey: string, token: string, location: string) {
  return {
    [v2TokenSettingFor(accountKey)]: token,
    [v2LocationSettingFor(accountKey)]: location,
  };
}

/** Both accounts provisioned, so nothing below passes for the wrong reason. */
const BOTH_ACCOUNTS = {
  ...provisioned(DEFAULT_ACCOUNT, 'cory-token', CORY),
  ...provisioned('school_of_data_analytics', 'school-token', SCHOOL),
};

const TRAINING_LEAD = { id: 4242, source: 'ccpp_winback' };

beforeEach(() => {
  mockGetSetting.mockReset();
  mockBrandForLead.mockReset();
});

describe('the brand layer is additive', () => {
  it('does not even look at the brand when no brand map is configured', async () => {
    settings({ [ROUTES_SETTING]: {}, ...BOTH_ACCOUNTS });

    const r = await resolveGhlAccountForLead(TRAINING_LEAD);

    // The query is skipped entirely, not just ignored: this runs on every synced lead.
    expect(mockBrandForLead).not.toHaveBeenCalled();
    expect(r).toMatchObject({ status: 'ready', routedBy: 'default' });
  });

  it('still honours the source map underneath', async () => {
    settings({
      [ROUTES_SETTING]: { open_house: 'school_of_data_analytics' },
      ...BOTH_ACCOUNTS,
    });

    const r = await resolveGhlAccountForLead({ id: 7, source: 'open_house' });

    expect(r).toMatchObject({
      status: 'ready',
      routedBy: 'source_group',
      account: { accountKey: 'school_of_data_analytics' },
    });
  });
});

describe('brand beats source', () => {
  it('THE REQUIREMENT: a training-brand lead goes to the school account, not the dialer', async () => {
    // `ccpp_winback` routes to the DEFAULT account by source. There are 20,837 of these and
    // 5,481 already sit in Agent Cory AI. The brand map is what moves them.
    settings({
      [ROUTES_SETTING]: {},
      [BRAND_ROUTES_SETTING]: { 'colaberry-training': 'school_of_data_analytics' },
      ...BOTH_ACCOUNTS,
    });
    mockBrandForLead.mockResolvedValue({
      status: 'brand', slug: 'colaberry-training', brandId: 'b-1', multiBrand: false,
    });

    const r = await resolveGhlAccountForLead(TRAINING_LEAD);

    expect(r).toMatchObject({
      status: 'ready',
      routedBy: 'brand',
      account: { accountKey: 'school_of_data_analytics', locationId: SCHOOL },
    });
  });

  it('lets several B2B brands share one account', async () => {
    settings({
      [ROUTES_SETTING]: {},
      [BRAND_ROUTES_SETTING]: {
        'colaberry-enterprise': DEFAULT_ACCOUNT,
        'ai-flotation': DEFAULT_ACCOUNT,
        worldoftaxonomy: DEFAULT_ACCOUNT,
        'colaberry-training': 'school_of_data_analytics',
      },
      ...BOTH_ACCOUNTS,
    });

    for (const slug of ['colaberry-enterprise', 'ai-flotation', 'worldoftaxonomy']) {
      mockBrandForLead.mockResolvedValue({ status: 'brand', slug, brandId: 'b', multiBrand: false });
      // eslint-disable-next-line no-await-in-loop
      const r = await resolveGhlAccountForLead({ id: 1, source: 'website' });
      expect(r).toMatchObject({ status: 'ready', routedBy: 'brand', account: { accountKey: DEFAULT_ACCOUNT } });
    }

    mockBrandForLead.mockResolvedValue({
      status: 'brand', slug: 'colaberry-training', brandId: 'b', multiBrand: false,
    });
    const training = await resolveGhlAccountForLead({ id: 2, source: 'website' });
    expect(training).toMatchObject({ account: { accountKey: 'school_of_data_analytics' } });
  });

  it('withholds a brand routed to an account nobody provisioned', async () => {
    // The live `ghl_account_routes` names "cora" for six groups and there is no cora credential,
    // which is why 90 syncs were withheld rather than misfiled. Same rule, keyed on brand.
    settings({
      [ROUTES_SETTING]: {},
      [BRAND_ROUTES_SETTING]: { 'colaberry-enterprise': 'cora' },
      ...BOTH_ACCOUNTS,
    });
    mockBrandForLead.mockResolvedValue({
      status: 'brand', slug: 'colaberry-enterprise', brandId: 'b', multiBrand: false,
    });

    expect(await resolveGhlAccountForLead({ id: 1, source: 'website' })).toEqual({
      status: 'unconfigured', accountKey: 'cora', settingKey: 'ghl_v2_token_cora',
    });
  });
});

describe('falling through, and refusing to', () => {
  it('a brand absent from the map falls through to the source map', async () => {
    // Matches this module's established convention for an absent GROUP: "no route configured"
    // defaults, while "a route IS configured and unreadable" withholds.
    settings({
      [ROUTES_SETTING]: { open_house: 'school_of_data_analytics' },
      [BRAND_ROUTES_SETTING]: { 'colaberry-training': 'school_of_data_analytics' },
      ...BOTH_ACCOUNTS,
    });
    mockBrandForLead.mockResolvedValue({
      status: 'brand', slug: 'ai-flotation', brandId: 'b', multiBrand: false,
    });

    const r = await resolveGhlAccountForLead({ id: 1, source: 'open_house' });
    expect(r).toMatchObject({ status: 'ready', routedBy: 'source_group' });
  });

  it('a lead with no brand context routes exactly as it did before', async () => {
    settings({
      [ROUTES_SETTING]: { open_house: 'school_of_data_analytics' },
      [BRAND_ROUTES_SETTING]: { 'colaberry-training': 'school_of_data_analytics' },
      ...BOTH_ACCOUNTS,
    });
    mockBrandForLead.mockResolvedValue({ status: 'no_context' });

    const r = await resolveGhlAccountForLead({ id: 1, source: 'open_house' });
    expect(r).toMatchObject({ status: 'ready', routedBy: 'source_group' });
  });

  it('FAIL CLOSED: a failed brand read withholds instead of falling through', async () => {
    // The dangerous case. If an unreadable brand looked like "no brand", a training lead would
    // quietly take the source path into the dialer account, which is the exact bug the brand
    // layer was built to fix.
    settings({
      [ROUTES_SETTING]: {},
      [BRAND_ROUTES_SETTING]: { 'colaberry-training': 'school_of_data_analytics' },
      ...BOTH_ACCOUNTS,
    });
    mockBrandForLead.mockResolvedValue({ status: 'unreadable', error: 'connection reset' });

    expect(await resolveGhlAccountForLead(TRAINING_LEAD)).toEqual({ status: 'brand_unreadable' });
  });

  it('FAIL CLOSED: an unreadable brand map withholds and names the setting', async () => {
    settings({
      [ROUTES_SETTING]: {},
      [BRAND_ROUTES_SETTING]: 'not json at all',
      ...BOTH_ACCOUNTS,
    });

    expect(await resolveGhlAccountForLead(TRAINING_LEAD)).toEqual({
      status: 'routes_unreadable', settingKey: BRAND_ROUTES_SETTING,
    });
    // And it refuses BEFORE spending a brand query, so a typo cannot cost a query per lead.
    expect(mockBrandForLead).not.toHaveBeenCalled();
  });

  it('a brand map with an empty value is unreadable, not partially applied', async () => {
    settings({
      [ROUTES_SETTING]: {},
      [BRAND_ROUTES_SETTING]: { 'colaberry-training': '' },
      ...BOTH_ACCOUNTS,
    });

    expect((await resolveGhlAccountForLead(TRAINING_LEAD)).status).toBe('routes_unreadable');
  });
});
