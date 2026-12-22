/**
 * Per-source GHL sub-account routing.
 *
 * Kes, 2026-08-25: open-house and training-site leads never reached the
 * "Colaberry School of Data Analytics" GHL account. Two causes. The sync was
 * never called on those paths, and the single stored `ghl_api_key` is scoped to
 * the **Agent Cory AI** sub-account, so even a wired-up sync would have written
 * 490 leads to the wrong CRM in front of an outbound dialer.
 *
 * The property these tests exist to protect is the withholding rule: a source
 * routed to an account with no key on file must resolve to something the caller
 * refuses to sync, NOT fall back to the default account. If someone later
 * "simplifies" that fallback back in, this suite is what should stop them.
 */
const mockGetSetting = jest.fn();

jest.mock('../../services/settingsService', () => ({
  getSetting: (k: string) => mockGetSetting(k),
}));

import {
  resolveGhlAccountForSource,
  parseRoutes,
  DEFAULT_ACCOUNT,
  ROUTES_SETTING,
} from '../../services/leads/ghlAccountRouting';
import {
  v2TokenSettingFor,
  v2LocationSettingFor,
} from '../../services/ghl/ghlCredentials';

/** Drives getSetting from a plain settings map. */
function settings(map: Record<string, unknown>) {
  mockGetSetting.mockImplementation((k: string) => Promise.resolve(map[k]));
}

/** A location id of the shape GHL actually issues, so the format check is exercised. */
const LOC = 'JFWwp8q7l6T12NWTIOKG';
const SCHOOL_LOC = 'ttBtJmxoLwjf18lIvvVD';

/**
 * Provision an account the way API v2 requires: a token AND a location.
 *
 * Under v1 one setting was enough, because the key was a JWT that named its own sub-account. A
 * v2 Private Integration Token declares nothing, so the location is stored beside it. Every
 * fixture below goes through this helper so that requirement cannot be half-applied in one test
 * and forgotten in another.
 */
function provisioned(accountKey: string, token: string, location = LOC) {
  return {
    [v2TokenSettingFor(accountKey)]: token,
    [v2LocationSettingFor(accountKey)]: location,
  };
}

/** The credential a ready outcome should carry for an account provisioned above. */
function credential(accountKey: string, token: string, location = LOC) {
  return { token, locationId: location, accountKey };
}

beforeEach(() => mockGetSetting.mockReset());

describe('the credential setting names', () => {
  /**
   * THIS CONTRACT DELIBERATELY CHANGED AT API v2, and the old test said it must not.
   *
   * It asserted `ghl_api_key` for the default account, reasoning that "renaming this would
   * orphan the credential already in production". That reasoning was right while v1 lived. v1
   * was retired on 2026-12-31 and stopped answering on 2026-12-06, so the v1 keys ARE orphaned,
   * by GHL rather than by us, and a v2 Private Integration Token is a different credential that
   * must not be stored under the same name.
   *
   * It must not, specifically, because the legacy `ghl_api_key` is still READ: it is the
   * fallback that supplies an already-provisioned account's location, decoded from the old
   * key's JWT. Overwriting it with a PIT would destroy the location at the same moment it
   * became required.
   */
  it('keeps the v2 token under its own name, leaving the legacy key readable', () => {
    expect(v2TokenSettingFor(DEFAULT_ACCOUNT)).toBe('ghl_v2_token');
    expect(v2TokenSettingFor(DEFAULT_ACCOUNT)).not.toBe('ghl_api_key');
  });

  it('namespaces every other account, for both halves of the credential', () => {
    expect(v2TokenSettingFor('school_of_data_analytics')).toBe(
      'ghl_v2_token_school_of_data_analytics'
    );
    expect(v2LocationSettingFor('school_of_data_analytics')).toBe(
      'ghl_v2_location_school_of_data_analytics'
    );
  });
});

describe('parseRoutes', () => {
  it('accepts an object or a JSON string', () => {
    expect(parseRoutes({ open_house: 'school' })).toEqual({ open_house: 'school' });
    expect(parseRoutes('{"open_house":"school"}')).toEqual({ open_house: 'school' });
  });

  it('treats an ABSENT setting as no routes — the legitimate pre-existing state', () => {
    for (const absent of [null, undefined, '']) {
      expect(parseRoutes(absent as unknown)).toEqual({});
    }
  });

  it('returns null for a setting that is PRESENT but unreadable', () => {
    // T214. These used to return {} as well, which then routed every lead to the
    // default account. An unreadable map is not "no routes" — it is "we do not
    // know", and those must not be the same answer.
    for (const corrupt of ['not json', '[]', 42, '[1,2]', 'null{']) {
      expect(parseRoutes(corrupt as unknown)).toBeNull();
    }
  });

  it('withholds the WHOLE map when any entry is present but unusable', () => {
    // This test previously asserted `{ e: 'ok' }` — it PINNED the permissive
    // behaviour as intended, which is what let the hole survive T214's
    // whole-map fix. A verifier found it by probing the real function rather
    // than reading it: `{"open_house": ""}` dropped the entry, then
    // `routes[group] || DEFAULT_ACCOUNT` fired and the lead resolved `ready`
    // into the Agent Cory AI dialer. Dropping an entry says "no route for this
    // group"; the truth is "a route IS configured and we cannot read it".
    for (const corrupt of [
      { open_house: '' },
      { open_house: '   ' },
      { open_house: 42 },
      { open_house: null },
      { open_house: { nested: 1 } },
      { good: 'school_of_data_analytics', bad: '' },
    ]) {
      expect(parseRoutes(corrupt as unknown)).toBeNull();
    }
  });

  it('still returns a readable map when every entry is usable', () => {
    // The control. Without it the test above is satisfied by a function that
    // returns null for everything, which would withhold all routing forever —
    // fail-closed taken to the point of being no routing at all.
    expect(parseRoutes({ open_house: 'school_of_data_analytics', webinar: ' trimmed ' }))
      .toEqual({ open_house: 'school_of_data_analytics', webinar: 'trimmed' });
  });
});

describe('resolveGhlAccountForSource', () => {
  it('uses the default account for an unrouted source', async () => {
    // Every source behaved this way before routing existed; unrouted must not change.
    settings({ [ROUTES_SETTING]: {}, ...provisioned(DEFAULT_ACCOUNT, 'default-token') });

    const r = await resolveGhlAccountForSource('apollo');

    expect(r).toEqual({
      status: 'ready',
      routedBy: 'default',
      account: credential(DEFAULT_ACCOUNT, 'default-token'),
    });
  });

  it('WITHHOLDS a routed source whose account has no key yet', async () => {
    // The whole point. open_house is routed to School of Data Analytics, whose
    // key is not provisioned. Falling back to the default here would write the
    // lead into Agent Cory AI.
    settings({
      [ROUTES_SETTING]: { open_house: 'school_of_data_analytics' },
      ghl_api_key: 'default-key-for-agent-cory',
      ghl_api_key_school_of_data_analytics: '',
    });

    const r = await resolveGhlAccountForSource('open_house');

    expect(r.status).toBe('unconfigured');
    expect(r).toMatchObject({
      accountKey: 'school_of_data_analytics',
      settingKey: v2TokenSettingFor('school_of_data_analytics'),
    });
    expect(JSON.stringify(r)).not.toContain('default-key-for-agent-cory');
  });

  it('WITHHOLDS when one entry is corrupt, instead of defaulting that lead', async () => {
    // The end-to-end half of the per-entry fix. Before it, an empty route value
    // was dropped, `routes.open_house || DEFAULT_ACCOUNT` returned the default,
    // and this resolved `ready` with the dialer's own key — a brand's lead
    // written into Agent Cory AI because its route was misconfigured rather
    // than absent. The unit assertion on `parseRoutes` alone would not have
    // caught a consumer that re-defaulted after it.
    settings({
      [ROUTES_SETTING]: { open_house: '' },
      ghl_api_key: 'default-key-for-agent-cory',
    });

    const r = await resolveGhlAccountForSource('open_house');

    expect(r).toEqual({ status: 'routes_unreadable', settingKey: ROUTES_SETTING });
    expect(JSON.stringify(r)).not.toContain('default-key-for-agent-cory');
  });

  it('the CONTROL: an absent group still defaults, so fail-closed is not fail-always', async () => {
    // Guards the fix from overreach. `open_house` is simply not in a readable
    // map, which is the legitimate pre-existing state, and that lead must still
    // reach the default account.
    settings({
      [ROUTES_SETTING]: { webinar: 'school_of_data_analytics' },
      ...provisioned(DEFAULT_ACCOUNT, 'default-token'),
    });

    const r = await resolveGhlAccountForSource('open_house');

    expect(r).toEqual({
      status: 'ready',
      routedBy: 'default',
      account: credential(DEFAULT_ACCOUNT, 'default-token'),
    });
  });

  it('routes to the sub-account once its key is provisioned', async () => {
    settings({
      [ROUTES_SETTING]: { open_house: 'school_of_data_analytics' },
      ...provisioned(DEFAULT_ACCOUNT, 'default-token'),
      ...provisioned('school_of_data_analytics', 'school-token', SCHOOL_LOC),
    });

    const r = await resolveGhlAccountForSource('open_house');

    expect(r).toEqual({
      status: 'ready',
      routedBy: 'source_group',
      account: credential('school_of_data_analytics', 'school-token', SCHOOL_LOC),
    });
  });

  it('folds every spelling of the training site onto one route', async () => {
    // leads.source is free text and training.colaberry.com has three spellings.
    // Routing on the group key rather than the raw source is what makes that safe.
    settings({
      [ROUTES_SETTING]: { training_colaberry: 'school_of_data_analytics' },
      ...provisioned(DEFAULT_ACCOUNT, 'default-token'),
      ...provisioned('school_of_data_analytics', 'school-token', SCHOOL_LOC),
    });

    for (const raw of [
      'training.colaberry.com',
      'training.colaberry.com/thank-you',
      'popup',
    ]) {
      const r = await resolveGhlAccountForSource(raw);
      expect(r).toMatchObject({
        status: 'ready',
        account: { accountKey: 'school_of_data_analytics' },
      });
    }
  });

  it('reports no_credentials when even the default key is missing', async () => {
    settings({ [ROUTES_SETTING]: {}, ...provisioned(DEFAULT_ACCOUNT, '') });
    expect(await resolveGhlAccountForSource('apollo')).toEqual({ status: 'no_credentials' });
  });

  it('trims a padded key rather than sending whitespace as a bearer token', async () => {
    settings({ [ROUTES_SETTING]: {}, ...provisioned(DEFAULT_ACCOUNT, '  padded-token  ') });
    const r = await resolveGhlAccountForSource('apollo');
    expect(r).toMatchObject({ status: 'ready', account: { token: 'padded-token' } });
  });

  it('withholds rather than defaulting when a key is only whitespace', async () => {
    settings({
      [ROUTES_SETTING]: { open_house: 'school_of_data_analytics' },
      ...provisioned(DEFAULT_ACCOUNT, 'default-token'),
      ...provisioned('school_of_data_analytics', '   ', SCHOOL_LOC),
    });
    expect((await resolveGhlAccountForSource('open_house')).status).toBe('unconfigured');
  });

  it('WITHHOLDS when the routes map is corrupt, even though the default key is usable', async () => {
    // T214 — THE FAIL-OPEN SUB-CASE, CLOSED. This test previously asserted the
    // opposite: that a corrupt map falls back to the default account, on the
    // reasoning that a broken map must not withhold every lead and the default key
    // is real. That argument has force, but the default account is Agent Cory AI,
    // the wrong CRM, in front of an outbound dialer — and a corrupt map means we
    // do not KNOW where the lead belongs, so choosing the dialer is a decision
    // made on no evidence. It also contradicted this module's own header and the
    // standing requirement that multi-account routing stay fail-closed.
    //
    // The objection is answered rather than ignored: the withholding is logged
    // per lead and writes a `status: 'withheld'` activity row, so a typo in the
    // setting surfaces instead of silently stopping every sync.
    settings({ [ROUTES_SETTING]: 'not json at all', ...provisioned(DEFAULT_ACCOUNT, 'default-token') });
    const r = await resolveGhlAccountForSource('open_house');
    expect(r).toEqual({ status: 'routes_unreadable', settingKey: ROUTES_SETTING });
  });

  it('still uses the default account when NO routes are configured', async () => {
    // The control that keeps the fix from becoming "withhold everything": an
    // absent map is not a corrupt one, and every source still syncs.
    settings({ [ROUTES_SETTING]: '', ...provisioned(DEFAULT_ACCOUNT, 'default-token') });
    const r = await resolveGhlAccountForSource('open_house');
    expect(r).toMatchObject({ status: 'ready', account: { accountKey: DEFAULT_ACCOUNT } });
  });

  it('handles a null source without throwing', async () => {
    settings({ [ROUTES_SETTING]: {}, ...provisioned(DEFAULT_ACCOUNT, 'default-token') });
    expect((await resolveGhlAccountForSource(null)).status).toBe('ready');
    expect((await resolveGhlAccountForSource(undefined)).status).toBe('ready');
  });
});

/**
 * BE7.2: Monday build sign-ups got their own source name after production's map was written. With no entry of its own the
 * group must go where the Open House goes, never to the default account, which is the dialer.
 */
describe('the Monday build group', () => {
  const school = 'school_of_data_analytics';
  const both = { ...provisioned(DEFAULT_ACCOUNT, 'default-token'), ...provisioned(school, 'school-token', SCHOOL_LOC), ...provisioned('cora', 'cora-token') };
  /** Production's stored row on 2026-12-15: nine groups, none of them monday_build. */
  const PROD_GROUPS = ['alumni', 'apollo', 'open_house', 'training_colaberry', 'g5', 'g6', 'g7', 'g8', 'g9'];
  const PROD_ROW = Object.fromEntries(PROD_GROUPS.map((g) => [g, ['alumni', 'open_house', 'training_colaberry'].includes(g) ? school : 'cora']));

  it.each([
    ['the stored production row', PROD_ROW],
    ['the code default', { open_house: school, training_colaberry: school, alumni: school }],
  ])('goes to the School of Data Analytics with %s', async (_name, routes) => {
    settings({ [ROUTES_SETTING]: routes, ...both });
    expect(await resolveGhlAccountForSource('monday_build')).toEqual({ status: 'ready', account: credential(school, 'school-token', SCHOOL_LOC), routedBy: 'source_group' });
  });

  it('is withheld, not sent to the dialer, when that account has no token', async () => {
    settings({ [ROUTES_SETTING]: PROD_ROW, ...provisioned(DEFAULT_ACCOUNT, 'default-token') });
    expect(await resolveGhlAccountForSource('monday_build')).toMatchObject({ status: 'unconfigured', accountKey: school });
  });

  it('its own entry in the map wins, and a group nobody named still uses the default', async () => {
    settings({ [ROUTES_SETTING]: { ...PROD_ROW, monday_build: 'cora' }, ...both });
    expect(await resolveGhlAccountForSource('monday_build')).toMatchObject({ account: { accountKey: 'cora' } });
    expect(await resolveGhlAccountForSource('something_new')).toMatchObject({ account: { accountKey: DEFAULT_ACCOUNT }, routedBy: 'default' });
  });
});
