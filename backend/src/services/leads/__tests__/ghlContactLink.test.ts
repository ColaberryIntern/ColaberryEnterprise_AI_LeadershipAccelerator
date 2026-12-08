import { locationIdFromApiKey, ghlContactUrl, ghlContactUrlForLead } from '../ghlContactLink';

const resolveGhlAccountForSource = jest.fn();
const resolveGhlAccountForLead = jest.fn();
jest.mock('../ghlAccountRouting', () => ({
  resolveGhlAccountForSource: (...a: unknown[]) => resolveGhlAccountForSource(...a),
  resolveGhlAccountForLead: (...a: unknown[]) => resolveGhlAccountForLead(...a),
}));

/**
 * A link to the WRONG sub-account is worse than no link.
 *
 * GHL answers a contact id that is not in the requested location with an empty record rather than
 * an error, so a wrong link does not look broken - it looks like the person is not in the CRM.
 * An operator checking whether somebody was synced would conclude they were not, which is the
 * exact question this link exists to answer. So every "we cannot say" path below returns null,
 * and the UI shows nothing.
 */

/** A LEGACY v1 key is a JWT; only the payload matters here, so the signature is a placeholder. */
function keyFor(payload: Record<string, unknown>): string {
  const b64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64');
  return `header.${b64}.signature`;
}

const SCHOOL = 'ttBtJmxoLwjf18lIvvVD';
const CORY = 'JFWwp8q7l6T12NWTIOKG';

/**
 * A ready route under API v2 carries the location as its own field.
 *
 * Under v1 the link layer decoded the location out of the key on every call. It no longer can:
 * a v2 Private Integration Token is not a JWT. The credential layer resolves and FORMAT-CHECKS
 * the location once (`ghl/ghlCredentials.ts`), so by the time a route is `ready` its
 * `locationId` is known good, and the "unreadable location" case cannot reach this module at
 * all - it surfaces as a withheld route, which the refusals below already cover.
 */
function readyRoute(accountKey: string, locationId: string) {
  return {
    status: 'ready',
    routedBy: 'source_group',
    account: { token: 'pit-token-never-in-a-url', locationId, accountKey },
  };
}

beforeEach(() => jest.clearAllMocks());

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
    resolveGhlAccountForSource.mockResolvedValue(readyRoute('school_of_data_analytics', SCHOOL));

    const url = await ghlContactUrl('free_signup', '6NtBjNn8kjgKGMx5cIxc');
    expect(url).toBe(`https://app.gohighlevel.com/v2/location/${SCHOOL}/contacts/detail/6NtBjNn8kjgKGMx5cIxc`);
  });

  it('points another brand at the default location', async () => {
    resolveGhlAccountForSource.mockResolvedValue(readyRoute('default', CORY));

    const url = await ghlContactUrl('ai-flotation', '6NtBjNn8kjgKGMx5cIxc');
    expect(url).toContain(`/location/${CORY}/`);
    expect(url).not.toContain(SCHOOL);
  });

  it('asks routing about the lead\'s own source', async () => {
    resolveGhlAccountForSource.mockResolvedValue({ status: 'no_credentials' });
    await ghlContactUrl('popup', '6NtBjNn8kjgKGMx5cIxc');
    expect(resolveGhlAccountForSource).toHaveBeenCalledWith('popup');
  });
});

describe('what it refuses to link to', () => {
  const ready = readyRoute('school_of_data_analytics', SCHOOL);

  it('no contact id means no link - the person was never synced', async () => {
    resolveGhlAccountForSource.mockResolvedValue(ready);
    expect(await ghlContactUrl('free_signup', null)).toBeNull();
    expect(await ghlContactUrl('free_signup', '')).toBeNull();
  });

  it('a withheld or unconfigured account means no link', async () => {
    // These are the states the routing layer uses to protect against misfiling. A link here
    // would contradict the sync's own decision not to write the contact.
    for (const status of ['unconfigured', 'no_credentials', 'routes_unreadable']) {
      resolveGhlAccountForSource.mockResolvedValue({ status });
      // eslint-disable-next-line no-await-in-loop
      expect(await ghlContactUrl('free_signup', '6NtBjNn8kjgKGMx5cIxc')).toBeNull();
    }
  });

  /**
   * This used to be "a key with no readable location means no link", and it tested a decode
   * that happened here. The decode moved to the credential layer at v2, which refuses to
   * report a credential ready unless it has a format-checked location, so an unreadable
   * location now arrives as one of the withheld statuses above rather than as a ready route
   * carrying rubbish. The check did not disappear; it moved, and
   * `ghl/__tests__/ghlCredentials.test.ts` is where it is now pinned.
   */
  it('cannot be handed a ready route without a location, by construction', async () => {
    resolveGhlAccountForSource.mockResolvedValue({ status: 'unconfigured' });
    expect(await ghlContactUrl('free_signup', '6NtBjNn8kjgKGMx5cIxc')).toBeNull();
  });

  it('never interpolates a contact id that is not shaped like one', async () => {
    resolveGhlAccountForSource.mockResolvedValue(ready);
    expect(await ghlContactUrl('free_signup', '../../../settings')).toBeNull();
    expect(await ghlContactUrl('free_signup', 'short')).toBeNull();
  });

  it('does not put the credential anywhere in the url', async () => {
    resolveGhlAccountForSource.mockResolvedValue(ready);
    const url = await ghlContactUrl('free_signup', '6NtBjNn8kjgKGMx5cIxc');
    expect(url).not.toContain('pit-token-never-in-a-url');
  });
});

/**
 * The lead-aware link, and why it exists.
 *
 * Routing is brand-first now, so for any lead whose brand overrides its source group the
 * source-only answer can disagree with where the contact was actually written. A link that
 * disagrees with the write is the dead end this whole module exists to prevent, so wherever the
 * lead id is to hand the caller should use this.
 */
describe('the lead-aware contact URL', () => {
  it('uses the same brand-first routing the sync used', async () => {
    resolveGhlAccountForLead.mockResolvedValue(readyRoute('school_of_data_analytics', SCHOOL));

    const url = await ghlContactUrlForLead({
      id: 4242, source: 'website', ghl_contact_id: '6NtBjNn8kjgKGMx5cIxc',
    });

    expect(resolveGhlAccountForLead).toHaveBeenCalledWith({ id: 4242, source: 'website' });
    expect(url).toBe(`https://app.gohighlevel.com/v2/location/${SCHOOL}/contacts/detail/6NtBjNn8kjgKGMx5cIxc`);
  });

  it('withholds a link for every non-ready route, exactly as the source-only version does', async () => {
    for (const status of ['unconfigured', 'no_credentials', 'routes_unreadable', 'brand_unreadable']) {
      resolveGhlAccountForLead.mockResolvedValue({ status });
      // eslint-disable-next-line no-await-in-loop
      expect(await ghlContactUrlForLead({
        id: 1, source: 'website', ghl_contact_id: '6NtBjNn8kjgKGMx5cIxc',
      })).toBeNull();
    }
  });

  it('no contact id means no link', async () => {
    resolveGhlAccountForLead.mockResolvedValue(readyRoute('default', CORY));
    expect(await ghlContactUrlForLead({ id: 1, source: 'website', ghl_contact_id: null })).toBeNull();
  });
});
