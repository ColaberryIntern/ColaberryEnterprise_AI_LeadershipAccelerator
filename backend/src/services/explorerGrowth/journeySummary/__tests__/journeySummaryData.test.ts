const queryMock = jest.fn();
jest.mock('../../../../config/database', () => ({ sequelize: { query: (...a: unknown[]) => queryMock(...a) } }));
jest.mock('../../explorerCampusService', () => ({ getOutreach: jest.fn() }));
/**
 * Mocked to cut the model chain, not for convenience. `explorerContactabilityService` pulls in
 * `models/index`, whose `Model.init` calls need a real Sequelize instance, which the mocked
 * database module above deliberately is not. The only thing this module contributes here is
 * the suppressed-status list, so it is supplied directly.
 */
jest.mock('../../explorerContactabilityService', () => ({
  SUPPRESSED_LEAD_STATUSES: ['unsubscribed', 'bounced'],
}));

import { loadJourneyTargets } from '../journeySummaryData';

/**
 * The target pool's ORDERING, which is a safety property rather than presentation.
 *
 * The run verifies the FIRST contact it writes and aborts the whole pass if the value did not
 * persist, so the order of this query decides whether a misconfigured sub-account aborts the
 * run or goes unnoticed. With no `ORDER BY`, Postgres was free to return the rows in any
 * order, and on 2026-11-29 the pool held 73 leads routed to a sub-account with no journey
 * field: the run would have written about 905 cards or zero depending on which lead came out
 * first.
 *
 * The suite reads the first statement only, which is why the mock can return an empty pool:
 * `loadJourneyTargets` short-circuits on an empty base result, so no other query or service
 * needs standing up to assert the thing under test.
 */
const sqlOf = (call: number): string => String(queryMock.mock.calls[call][0]);

beforeEach(() => {
  queryMock.mockReset();
  queryMock.mockResolvedValue([]);
});

describe('the journey target pool is ordered', () => {
  it('asks the database for the pool in a defined order', async () => {
    await loadJourneyTargets(new Date('2026-11-30T12:00:00Z'));
    expect(queryMock).toHaveBeenCalled();
    expect(sqlOf(0)).toMatch(/ORDER BY/i);
  });

  it('CONTROL: it really is the pool query being read, not another statement', async () => {
    // Without this, the assertion above would also pass against any query that happened to
    // carry an ORDER BY, and the test would be checking nothing in particular.
    await loadJourneyTargets(new Date('2026-11-30T12:00:00Z'));
    const sql = sqlOf(0);
    expect(sql).toMatch(/FROM explorer_journey_profiles p/);
    expect(sql).toMatch(/JOIN leads l ON l\.id = p\.lead_id/);
  });

  it('orders TOTALLY, so Postgres cannot break a tie differently between runs', async () => {
    // `p.lead_id` alone is not guaranteed unique: nothing in the schema forbids two profiles
    // pointing at one lead. A partial order would leave the tie to the planner and put the
    // non-determinism straight back.
    await loadJourneyTargets(new Date('2026-11-30T12:00:00Z'));
    const sql = sqlOf(0);
    const clause = sql.slice(sql.search(/ORDER BY/i));
    expect(clause).toMatch(/p\.lead_id/);
    expect(clause).toMatch(/p\.enrollment_id/);
    // The profile's own key must come after the lead id, as the tie-break rather than the
    // primary sort.
    expect(clause.indexOf('enrollment_id')).toBeGreaterThan(clause.indexOf('lead_id'));
  });

  it('short-circuits on an empty pool without asking anything else', async () => {
    // Pins the assumption the three tests above rely on.
    const out = await loadJourneyTargets(new Date('2026-11-30T12:00:00Z'));
    expect(out).toEqual([]);
    expect(queryMock).toHaveBeenCalledTimes(1);
  });
});
