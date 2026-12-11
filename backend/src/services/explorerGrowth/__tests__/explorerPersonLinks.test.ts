const mockUrls = jest.fn();
jest.mock('../../leads/ghlContactLinkBatch', () => ({ ghlContactUrlsForLeads: (...a: unknown[]) => mockUrls(...a) }));
const mockQuery = jest.fn();
jest.mock('../../../config/database', () => ({ sequelize: { query: (...a: unknown[]) => mockQuery(...a) } }));
// eslint-disable-next-line import/first
import { withGhlUrls, withPersonLinks } from '../explorerPersonLinks';

/**
 * Every learner row carries the 360 and GHL links (2026-10-26). The GHL URL is the routed builder's answer (the right sub-account) or
 * null: never guessed, and a CRM failure never empties the table.
 *
 * CHANGED 2026-12-10: the seam is now `ghlContactLinkBatch.ghlContactUrlsForLeads`, which answers a whole page in one resolution
 * instead of one per row, and consults the sub-account the contact was RECORDED in before the current route. Every case the old file
 * pinned is still pinned; the two new ones at the end are the reasons the seam moved.
 */
beforeEach(() => { mockUrls.mockReset(); mockQuery.mockReset(); });
const URL = 'https://app.gohighlevel.com/v2/location/LOC12345/contacts/detail/CONTACT123';

/** Answer every id asked about with `url`, which is what the real resolver guarantees. */
function resolveAllTo(url: string | null) {
  mockUrls.mockImplementation(async (leads: { id: number }[]) => new Map(leads.map((l) => [l.id, url])));
}

describe('withGhlUrls (queries that already joined the lead)', () => {
  it('builds the URL from the lead source and contact id, and drops the raw columns', async () => {
    resolveAllTo(URL);
    const [row] = await withGhlUrls([{ enrollment_id: 'e1', ghl_contact_id: 'CONTACT123', lead_source: 'colaberry_training' }]);
    expect(mockUrls).toHaveBeenCalledWith([
      { id: -1, source: 'colaberry_training', ghl_contact_id: 'CONTACT123', ghl_account_key: undefined },
    ]);
    expect(row).toEqual({ enrollment_id: 'e1', ghl_url: URL });
  });

  it('no contact id: no link and no lookup', async () => {
    const [row] = await withGhlUrls([{ enrollment_id: 'e1', ghl_contact_id: null, lead_source: null }]);
    expect(row.ghl_url).toBeNull();
    expect(mockUrls).not.toHaveBeenCalled();
  });

  it('the builder saying "unknown" (no location for that account) stays null', async () => {
    resolveAllTo(null);
    expect((await withGhlUrls([{ enrollment_id: 'e1', ghl_contact_id: 'CONTACT123', lead_source: 'x' }]))[0].ghl_url).toBeNull();
  });

  it('a CRM failure leaves every link null and keeps the rows', async () => {
    mockUrls.mockRejectedValue(new Error('settings down'));
    const spy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const rows = await withGhlUrls([{ enrollment_id: 'e1', ghl_contact_id: 'CONTACT123', lead_source: 'x' }, { enrollment_id: 'e2', ghl_contact_id: null, lead_source: null }]);
    expect(rows.map((r) => [r.enrollment_id, r.ghl_url])).toEqual([['e1', null], ['e2', null]]);
    expect(String(spy.mock.calls[0][0])).toContain('ghl_contact_links_unavailable');
    spy.mockRestore();
  });

  /**
   * ADDED 2026-12-10. The feed Cora joins on is 107 rows; resolving per row cost a settings read per row, which is what this
   * assertion exists to keep from coming back.
   */
  it('resolves a whole page in ONE call, and never lets one row answer for another', async () => {
    mockUrls.mockImplementation(async (leads: { id: number }[]) => new Map(leads.map((l) => [l.id, `url-for-${l.id}`])));
    const rows = await withGhlUrls([
      { enrollment_id: 'e1', ghl_contact_id: 'CONTACT123', lead_source: 'a' },
      { enrollment_id: 'e2', ghl_contact_id: null, lead_source: null },
      { enrollment_id: 'e3', ghl_contact_id: 'CONTACT456', lead_source: 'b' },
    ]);

    expect(mockUrls).toHaveBeenCalledTimes(1);
    // The row with no contact id keeps its null AND does not shift the other two onto each other's answers, which is the bug an
    // index-aligned array would have hidden.
    expect(rows.map((r) => r.ghl_url)).toEqual(['url-for--1', null, 'url-for--3']);
  });

  /**
   * ADDED 2026-12-10. Where the caller has the real lead id, it is passed, so the resolver can use the RECORDED sub-account. Every
   * learner here is a Colaberry Training alum, the population whose route moved on 2026-12-08 while their contacts did not.
   */
  it('passes the real lead id and the recorded sub-account when the query selected them', async () => {
    resolveAllTo(URL);
    await withGhlUrls([{
      enrollment_id: 'e1', lead_id: '4242', ghl_contact_id: 'CONTACT123', lead_source: 'ccpp_winback', ghl_account_key: 'default',
    }]);
    expect(mockUrls).toHaveBeenCalledWith([
      { id: 4242, source: 'ccpp_winback', ghl_contact_id: 'CONTACT123', ghl_account_key: 'default' },
    ]);
  });

  it('never returns the recorded account key to a caller', async () => {
    resolveAllTo(URL);
    const [row] = await withGhlUrls([{
      enrollment_id: 'e1', ghl_contact_id: 'CONTACT123', lead_source: 'x', ghl_account_key: 'school_of_data_analytics',
    }]);
    expect(row).toEqual({ enrollment_id: 'e1', ghl_url: URL });
    expect(Object.keys(row)).not.toContain('ghl_account_key');
  });
});

describe('withPersonLinks (rows that only carry the enrollment)', () => {
  it('adds the lead id and the GHL URL from one batched lookup', async () => {
    mockQuery.mockResolvedValue([{ enrollment_id: 'e1', lead_id: '42', ghl_contact_id: 'CONTACT123', source: 's', ghl_account_key: null }]);
    resolveAllTo(URL);
    const rows = await withPersonLinks([{ enrollment_id: 'e1', email: 'a@example.com' }, { enrollment_id: 'e9', email: 'b@example.com' }]);
    expect(mockQuery).toHaveBeenCalledTimes(1);
    expect(mockQuery.mock.calls[0][1].replacements).toEqual({ ids: ['e1', 'e9'] });
    expect(rows).toEqual([
      { enrollment_id: 'e1', email: 'a@example.com', lead_id: 42, ghl_url: URL },
      { enrollment_id: 'e9', email: 'b@example.com', lead_id: null, ghl_url: null },
    ]);
  });

  it('an empty page makes no query', async () => {
    expect(await withPersonLinks([])).toEqual([]);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  /**
   * ADDED 2026-12-10. This is the surface Kes reported on 2026-12-09: the v1 outreach ranking feed, where Cora joins each row to its
   * GHL contact through `ghl_url`. It must ask by the lead's REAL id and hand over the recorded sub-account.
   */
  it('resolves by real lead id, carrying the recorded sub-account', async () => {
    mockQuery.mockResolvedValue([
      { enrollment_id: 'e1', lead_id: '42', ghl_contact_id: 'CONTACT123', source: 'ccpp_winback', ghl_account_key: 'default' },
      { enrollment_id: 'e2', lead_id: null, ghl_contact_id: null, source: null, ghl_account_key: null },
    ]);
    resolveAllTo(URL);

    await withPersonLinks([{ enrollment_id: 'e1' }, { enrollment_id: 'e2' }]);

    expect(mockUrls).toHaveBeenCalledTimes(1);
    // The learner with no lead is never asked about: a synthetic id there could collide with a real lead's brand context.
    expect(mockUrls).toHaveBeenCalledWith([
      { id: 42, source: 'ccpp_winback', ghl_contact_id: 'CONTACT123', ghl_account_key: 'default' },
    ]);
  });

  it('a learner with a lead but no contact id is not asked about', async () => {
    mockQuery.mockResolvedValue([{ enrollment_id: 'e1', lead_id: '42', ghl_contact_id: null, source: 's', ghl_account_key: null }]);
    resolveAllTo(URL);

    const rows = await withPersonLinks([{ enrollment_id: 'e1' }]);

    expect(mockUrls).toHaveBeenCalledWith([]);
    expect(rows[0].lead_id).toBe(42);
    expect(rows[0].ghl_url).toBeNull();
  });
});
