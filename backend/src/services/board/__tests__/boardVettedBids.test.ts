const mockContainer = jest.fn(), mockFeed = jest.fn(), mockFacts = jest.fn(), mockBoard = jest.fn();
jest.mock('../../../scripts/lib/factoryDemoContainer', () => ({ lookupGovContractsContainer: (...a: unknown[]) => mockContainer(...a) }));
jest.mock('../../factory/opportunities/oppPulseClient', () => ({ fetchBestFitOpportunities: (...a: unknown[]) => mockFeed(...a) }));
jest.mock('../../factory/opportunities/govDiscoveryBoardFacts', () => ({ loadBoardFacts: (...a: unknown[]) => mockFacts(...a) }));
jest.mock('../../factory/opportunities/govDiscoveryBoard', () => ({ buildDiscoveryBoard: (...a: unknown[]) => mockBoard(...a) }));
jest.mock('../../factory/opportunities/govOpportunitySweep', () => ({ centralToday: () => '2026-12-02' }));

import { CACHE_MS, resetVettedCache, vettedBids } from '../boardVettedBids';

/** vettedBids: the same discovery board as the morning email, cached, never throwing (CC-20261201-4x3a). */
const row = { stage: 'vetted', fromSnapshot: false, vetting: { coveragePct: 90, reason: 'fits', quote: null },
  opportunity: { uuid: 'Bf-1', title: 'Dallas LMS', agency: 'Dallas', closeDate: '2026-12-10', fitScore: 80, estimatedValue: null, sourceUrl: 'https://b/1' } };
let warn: jest.SpyInstance;
beforeEach(() => {
  jest.clearAllMocks(); resetVettedCache();
  mockContainer.mockResolvedValue({ tenant: { id: 't1' } });
  mockFeed.mockResolvedValue({ opportunities: [row.opportunity], source: 'live' });
  mockFacts.mockResolvedValue({ sweepActs: true });
  mockBoard.mockReturnValue({ rows: [row, { ...row, stage: 'to_read' }] });
  warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
});
afterEach(() => warn.mockRestore());

it('reads the board like the email does (snapshot feed never sweeps) and keeps only vetted rows', async () => {
  const out = await vettedBids(1000);
  expect(out.map((v) => v.id)).toEqual(['Bf-1']);
  expect(out[0]).toMatchObject({ daysLeft: 8, priority: false, coveragePct: 90, openUrl: expect.stringContaining('gws%3ABf-1') });
  expect(mockFacts).toHaveBeenCalledWith('t1');
  expect(mockBoard.mock.calls[0][1]).toMatchObject({ sweepActs: true });
  resetVettedCache(); mockFeed.mockResolvedValue({ opportunities: [], source: 'snapshot' });
  await vettedBids(1000);
  expect(mockBoard.mock.calls[1][1]).toMatchObject({ sweepActs: false });
});

it('is cached for CACHE_MS, then read again; the same call twice gives the same list', async () => {
  const a = await vettedBids(1000), b = await vettedBids(1000 + CACHE_MS - 1);
  expect(b).toBe(a); expect(mockFeed).toHaveBeenCalledTimes(1);
  await vettedBids(1000 + CACHE_MS); expect(mockFeed).toHaveBeenCalledTimes(2);
});

it('a failed read never throws: [] the first time (logged with its class), the last good list after that', async () => {
  mockFeed.mockRejectedValueOnce(new TypeError('down'));
  expect(await vettedBids(1)).toEqual([]);
  expect(String(warn.mock.calls[0][0])).toMatch(/board_queue_vetted_failed.*TypeError/);
  const good = await vettedBids(2);
  expect(good).toHaveLength(1);
  mockFeed.mockRejectedValueOnce(new Error('down again'));
  expect(await vettedBids(2 + CACHE_MS)).toBe(good);
});

it('no gov container: an empty list, no feed read', async () => {
  mockContainer.mockResolvedValue(null);
  expect(await vettedBids(5)).toEqual([]);
  expect(mockFeed).not.toHaveBeenCalled();
});
