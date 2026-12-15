/**
 * proposalFactScope - one bid's answers never ground another bid's proposal. The rows below are modeled on the real
 * library on 2026-12-15, where 19 answers given for one city's asset-management bid were reaching every other bid.
 */
const queryMock = jest.fn();
const approvedFactRows = jest.fn();
const approvedReferences = jest.fn();
jest.mock('../../../../config/database', () => ({ sequelize: { query: (...a: any[]) => queryMock(...a) } }));
jest.mock('../govCompanyLibrary', () => ({
  approvedFactRows: (...a: any[]) => approvedFactRows(...a),
  approvedReferences: (...a: any[]) => approvedReferences(...a),
}));

import { factBelongsToBid, groundingFactsForBid, referencesForBid, answeredOnBid, bidSubject } from '../proposalFactScope';

const OREM = 'Internal Software Development Team Assessment & Optimization';
const none = { factIds: new Set<string>(), keyValues: new Set<string>() };
const fact = (key: string, subject: string | null, value = 'v', id = key) => ({ id, key, value, subject });

/** Answer the two lookups by SQL, so the order they run in does not matter. */
function db(name: string | null | Error, gaps: unknown[] | Error = []): void {
  queryMock.mockImplementation(async (sql: string) => {
    const r = sql.includes('delivery_projects') ? (name instanceof Error ? name : [{ name }]) : gaps;
    if (r instanceof Error) throw r;
    return r;
  });
}

let errorLog: jest.SpyInstance;
beforeEach(() => { jest.clearAllMocks(); errorLog = jest.spyOn(console, 'error').mockImplementation(() => undefined); });
afterEach(() => errorLog.mockRestore());

describe('factBelongsToBid', () => {
  it.each([
    ['The Exact Address For The Introductory Letter', 'asset_mgmt'],
    ['The Number Of Buildings And Facilities To Be Covered', 'asset_mgmt'],
    ['Proposed Pricing Total', 'asset_mgmt'],
    ["The City's Authorized Representative", 'asset_mgmt'],
    ['Vendor Registration Contact Email', 'asset_mgmt'],
    ['Bond Amount Required By The City', 'asset_mgmt'],
    ['Certificate Of Insurance Holder Name And Address', 'asset_mgmt'],
    ['Number Of Certified Users', 'asset_mgmt'],
    ['Point Of Contact', 'software'], // same subject, but a contact always belongs to the bid that asked
  ])('drops another bid\'s answer: %s (%s)', (key, subject) => {
    expect(factBelongsToBid(fact(key, subject), 'software', none)).toBe(false);
  });

  it.each([
    ['Years In Business', null], ['Years In Business', ''], ['Years In Business', 'general'],
    ['Access Control Approach', 'security'], ['Release Process', 'software'],
    ['UEI', 'asset_mgmt'], ['Insurance Coverage', 'asset_mgmt'], ['Small Business Status', 'asset_mgmt'],
    ['The Name Of The Authorized Representative', 'asset_mgmt'],
  ])('keeps a fact this bid may use: %s (%s)', (key, subject) => {
    expect(factBelongsToBid(fact(key, subject), 'software', none)).toBe(true);
  });

  it('a bid with no clear subject still refuses another bid\'s tagged answers', () => {
    expect(factBelongsToBid(fact('The Number Of Buildings', 'asset_mgmt'), 'general', none)).toBe(false);
  });
});

describe('groundingFactsForBid', () => {
  const buildings = fact('Number Of Buildings', 'asset_mgmt', '9', 'f1');
  const uei = fact('UEI', 'asset_mgmt', 'ABC', 'f2');

  it('gives the Orem bid the company fact and not the other city\'s building count', async () => {
    db(OREM); approvedFactRows.mockResolvedValue([buildings, uei]);
    expect(await groundingFactsForBid('t', 'orem')).toEqual(['UEI: ABC']);
    expect(approvedFactRows).toHaveBeenCalledWith('t');
  });

  it('keeps a fact answered on this bid whatever its tag, by pointer', async () => {
    db(OREM, [{ need_key: null, question: 'q', answer: 'x', answer_ref: 'f1' }]);
    approvedFactRows.mockResolvedValue([buildings]);
    expect(await groundingFactsForBid('t', 'orem')).toEqual(['Number Of Buildings: 9']);
  });

  it('keeps it by key and value when the answer saved no pointer, and not on the value alone', async () => {
    approvedFactRows.mockResolvedValue([buildings]);
    db(OREM, [{ need_key: 'fact:number_of_buildings', question: 'q', answer: '9', answer_ref: null }]);
    expect(await groundingFactsForBid('t', 'orem')).toEqual(['Number Of Buildings: 9']);
    db(OREM, [{ need_key: 'fact:number_of_developers', question: 'q', answer: '9', answer_ref: null }]);
    expect(await groundingFactsForBid('t', 'orem')).toEqual([]);
  });

  it('ignores an answer that was copied in from a sibling bid', async () => {
    db(OREM); await answeredOnBid('orem');
    expect(queryMock.mock.calls[0][0]).toContain("COALESCE(resolution_payload->>'propagated', 'false') <> 'true'");
  });

  it('a failed lookup is logged with its class and the subject rule still applies', async () => {
    db(new TypeError('down'), new RangeError('down'));
    approvedFactRows.mockResolvedValue([buildings, uei]);
    expect(await groundingFactsForBid('t', 'orem')).toEqual(['UEI: ABC']);
    const classes = errorLog.mock.calls.map((c) => JSON.parse(c[0]).error_class).sort();
    expect(classes).toEqual(['RangeError', 'TypeError']);
  });
});

describe('referencesForBid', () => {
  it('drops a reference tagged for other work and keeps untagged and same-subject ones', async () => {
    db(OREM);
    approvedReferences.mockResolvedValue([{ client: 'A', subject: 'asset_mgmt' }, { client: 'B', subject: null }, { client: 'C', subject: 'software' }]);
    expect((await referencesForBid('t', 'orem')).map((r) => r.client)).toEqual(['B', 'C']);
  });
});

describe('referencesForBid with no readable subject', () => {
  const refs = [{ client: 'A', subject: 'asset_mgmt' }, { client: 'B', subject: null }, { client: 'D', subject: 'general' }];

  it.each([
    ['the name lookup fails', new TypeError('down')],
    ['the name gives no subject', 'City of Somewhere RFP 2026-14'],
    ['the project has no name', null],
  ])('refuses a reference tagged for other work when %s', async (_why, name) => {
    db(name); approvedReferences.mockResolvedValue(refs);
    expect((await referencesForBid('t', 'orem')).map((r) => r.client)).toEqual(['B', 'D']);
  });
});

describe('bidSubject', () => {
  it('reads the Orem bid as software, and an unknown project as general', async () => {
    db(OREM); expect(await bidSubject('orem')).toBe('software');
    db(null); expect(await bidSubject('x')).toBe('general');
  });
});
