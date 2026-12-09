/**
 * OH1p (Nov 18, the night before the Open House): the countdown text would have failed for every
 * consented registrant. Their GHL contacts live in the School of Data Analytics sub-account, and
 * sendSmsViaGhl wrote `cory_sms_composed` with the default (Agent Cory AI) key, which cannot see
 * them. Pinned here: the credential follows the lead's source, an unroutable source yields no
 * credential, and sendSmsViaGhl passes the credential it is given to the contact update.
 *
 * Rewritten for API v2 (Dec 7): a credential is a PAIR, token plus locationId, because a Private
 * Integration Token declares no location of its own. The incident this file pins is unchanged -
 * only the shape of the thing that gets routed is.
 */
const settings: Record<string, unknown> = {};
jest.mock('../settingsService', () => ({ getSetting: jest.fn(async (k: string) => settings[k]) }));

import { ghlCredentialForSource } from '../leads/ghlAccountRouting';

describe('ghlCredentialForSource', () => {
  beforeEach(() => {
    for (const k of Object.keys(settings)) delete settings[k];
    settings.ghl_v2_token = 'default-token';
    settings.ghl_v2_location = 'default-location';
    settings.ghl_v2_token_school_of_data_analytics = 'school-token';
    settings.ghl_v2_location_school_of_data_analytics = 'school-location';
    settings.ghl_account_routes = JSON.stringify({ open_house: 'school_of_data_analytics' });
  });

  it('gives an open house lead the School account credential, not the default', async () => {
    expect(await ghlCredentialForSource('open_house')).toEqual({
      token: 'school-token',
      locationId: 'school-location',
      accountKey: 'school_of_data_analytics',
    });
  });

  it('gives an unrouted source the default credential', async () => {
    expect(await ghlCredentialForSource('apollo')).toEqual({
      token: 'default-token',
      locationId: 'default-location',
      accountKey: 'default',
    });
  });

  it('gives no credential when the route map is unreadable (never guesses the default)', async () => {
    settings.ghl_account_routes = '{not json';
    expect(await ghlCredentialForSource('open_house')).toBeNull();
  });

  it('gives no credential when the routed account has no token on file', async () => {
    delete settings.ghl_v2_token_school_of_data_analytics;
    expect(await ghlCredentialForSource('open_house')).toBeNull();
  });

  it('gives no credential when the routed account has a token but no location', async () => {
    // Half-provisioned is its own failure mode under v2: the token alone cannot name a location,
    // so sending anyway would write into whichever account the API decided to assume.
    delete settings.ghl_v2_location_school_of_data_analytics;
    expect(await ghlCredentialForSource('open_house')).toBeNull();
  });
});

describe('sendSmsViaGhl', () => {
  const fetchMock = jest.fn(async (..._args: any[]) => ({
    ok: true,
    status: 200,
    json: async () => ({}),
    text: async () => '{}',
  }));
  beforeAll(() => {
    (global as any).fetch = fetchMock;
    settings.ghl_v2_token = 'default-token';
    settings.ghl_v2_location = 'default-location';
  });

  it('authenticates the contact update with the credential it is given', async () => {
    const { sendSmsViaGhl } = await import('../ghlService');
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
    await sendSmsViaGhl('contact-1', 'Hi, the Open House starts at 6:30 PM today.', {
      token: 'school-token',
      locationId: 'school-location',
      accountKey: 'school_of_data_analytics',
    });
    const [url, init] = fetchMock.mock.calls[fetchMock.mock.calls.length - 1] as [string, any];
    expect(url).toContain('/contacts/contact-1');
    expect(JSON.stringify(init.headers)).toContain('school-token');
    expect(JSON.stringify(init.headers)).not.toContain('default-token');
    expect(init.body).toContain('cory_sms_composed');
  });
});
