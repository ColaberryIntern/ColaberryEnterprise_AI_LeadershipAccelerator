/**
 * The v2 credential pair: a token AND a location.
 *
 * WHAT THESE TESTS PROTECT. Under v1 a credential was one string, and the location was decoded
 * out of it because the key was a JWT. A v2 Private Integration Token declares nothing, so the
 * location became a second stored value - and the moment a destination is two values instead of
 * one, "half provisioned" becomes a state that can exist. These tests pin the rule that half
 * provisioned is NOT ready: a token with no establishable location must withhold, because a
 * write with no location either fails or, worse, lands wherever GHL decides.
 *
 * The location check used to live in `leads/ghlContactLink.ts` and guarded a URL. It now lives
 * here and guards the WRITE as well, so the link and the sync cannot disagree about where a
 * person is.
 */
const mockGetSetting = jest.fn();
jest.mock('../../settingsService', () => ({
  getSetting: (k: string) => mockGetSetting(k),
}));

import {
  resolveGhlCredential,
  resolveGhlLocation,
  locationIdFromApiKey,
  v2TokenSettingFor,
  v2LocationSettingFor,
  legacyKeySettingFor,
  DEFAULT_ACCOUNT,
} from '../ghlCredentials';

function settings(map: Record<string, unknown>) {
  mockGetSetting.mockImplementation((k: string) => Promise.resolve(map[k]));
}

/** A legacy v1 key is a JWT; only the payload matters, so the signature is a placeholder. */
function legacyKey(payload: Record<string, unknown>): string {
  return `header.${Buffer.from(JSON.stringify(payload), 'utf8').toString('base64')}.signature`;
}

const SCHOOL = 'ttBtJmxoLwjf18lIvvVD';
const CORY = 'JFWwp8q7l6T12NWTIOKG';

beforeEach(() => mockGetSetting.mockReset());

describe('setting names', () => {
  it('keeps the default account unsuffixed and every other account namespaced', () => {
    expect(v2TokenSettingFor(DEFAULT_ACCOUNT)).toBe('ghl_v2_token');
    expect(v2LocationSettingFor(DEFAULT_ACCOUNT)).toBe('ghl_v2_location');
    expect(legacyKeySettingFor(DEFAULT_ACCOUNT)).toBe('ghl_api_key');
    expect(v2TokenSettingFor('school')).toBe('ghl_v2_token_school');
    expect(v2LocationSettingFor('school')).toBe('ghl_v2_location_school');
    expect(legacyKeySettingFor('school')).toBe('ghl_api_key_school');
  });

  it('does not store the v2 token where the legacy key lives', () => {
    // The legacy key is still READ, as the location fallback. Overwriting it with a PIT would
    // destroy the location at the moment it became required.
    expect(v2TokenSettingFor(DEFAULT_ACCOUNT)).not.toBe(legacyKeySettingFor(DEFAULT_ACCOUNT));
  });
});

describe('locationIdFromApiKey', () => {
  it('returns the location a legacy key is scoped to', () => {
    expect(locationIdFromApiKey(legacyKey({ location_id: SCHOOL, version: 1 }))).toBe(SCHOOL);
  });

  it('returns null rather than a guess for anything unreadable', () => {
    for (const bad of [null, undefined, '', 'not-a-jwt', 'only.two', legacyKey({ version: 1 })]) {
      expect(locationIdFromApiKey(bad as string)).toBeNull();
    }
  });

  it('rejects a location that is not shaped like an id', () => {
    // A payload claiming something odd must not reach a URL or a query string.
    expect(locationIdFromApiKey(legacyKey({ location_id: '../../evil' }))).toBeNull();
    expect(locationIdFromApiKey(legacyKey({ location_id: 42 }))).toBeNull();
    expect(locationIdFromApiKey(legacyKey({ location_id: 'short' }))).toBeNull();
  });
});

describe('resolveGhlLocation', () => {
  it('prefers the explicit setting', async () => {
    settings({ ghl_v2_location: CORY, ghl_api_key: legacyKey({ location_id: SCHOOL }) });
    expect(await resolveGhlLocation(DEFAULT_ACCOUNT)).toBe(CORY);
  });

  it('falls back to the legacy key, so provisioning is one value to paste', async () => {
    settings({ ghl_api_key: legacyKey({ location_id: SCHOOL }) });
    expect(await resolveGhlLocation(DEFAULT_ACCOUNT)).toBe(SCHOOL);
  });

  it('does NOT fall back when an explicit location is present but malformed', async () => {
    // An operator who typed a location meant that account. Quietly using a different one would
    // write to a sub-account nobody chose, which is worse than refusing.
    settings({ ghl_v2_location: '../../evil', ghl_api_key: legacyKey({ location_id: SCHOOL }) });
    expect(await resolveGhlLocation(DEFAULT_ACCOUNT)).toBeNull();
  });

  it('is null when there is nothing to go on', async () => {
    settings({});
    expect(await resolveGhlLocation(DEFAULT_ACCOUNT)).toBeNull();
  });
});

describe('resolveGhlCredential', () => {
  it('is ready when both halves are on file', async () => {
    settings({ ghl_v2_token_school: 'pit-abc', ghl_v2_location_school: SCHOOL });
    expect(await resolveGhlCredential('school')).toEqual({
      status: 'ready',
      credential: { token: 'pit-abc', locationId: SCHOOL, accountKey: 'school' },
    });
  });

  it('trims the token rather than sending whitespace as a bearer token', async () => {
    settings({ ghl_v2_token_school: '  pit-abc  ', ghl_v2_location_school: SCHOOL });
    expect(await resolveGhlCredential('school')).toMatchObject({
      status: 'ready', credential: { token: 'pit-abc' },
    });
  });

  it('reports no_token for an account that has not been provisioned', async () => {
    settings({ ghl_v2_location_school: SCHOOL });
    expect(await resolveGhlCredential('school')).toEqual({
      status: 'no_token', accountKey: 'school', settingKey: 'ghl_v2_token_school',
    });
  });

  it('treats a whitespace-only token as absent', async () => {
    settings({ ghl_v2_token_school: '   ', ghl_v2_location_school: SCHOOL });
    expect((await resolveGhlCredential('school')).status).toBe('no_token');
  });

  it('THE POINT: a token with no establishable location is NOT ready', async () => {
    // Half provisioned is the state v2 made possible. A v2 contact call carries the location in
    // the request, so sending without one either fails or lands somewhere we did not choose.
    settings({ ghl_v2_token_school: 'pit-abc' });
    expect(await resolveGhlCredential('school')).toEqual({
      status: 'no_location', accountKey: 'school', settingKey: 'ghl_v2_location_school',
    });
  });

  it('accepts a token provisioned against a LEGACY key for its location', async () => {
    // The migration path: the token is new, the location comes from the v1 key we already hold.
    settings({ ghl_v2_token: 'pit-abc', ghl_api_key: legacyKey({ location_id: CORY }) });
    expect(await resolveGhlCredential(DEFAULT_ACCOUNT)).toMatchObject({
      status: 'ready', credential: { locationId: CORY, accountKey: DEFAULT_ACCOUNT },
    });
  });
});
