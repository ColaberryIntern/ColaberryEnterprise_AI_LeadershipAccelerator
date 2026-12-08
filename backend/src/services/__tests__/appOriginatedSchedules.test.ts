import { appOriginatedScheduleIds, appOriginatedPaymentIds } from '../appOriginatedSchedules';
import { sequelize } from '../../config/database';
import { loadLinks } from '../paysimpleChargeLedgerService';

jest.mock('../../config/database', () => ({
  sequelize: { query: jest.fn() },
}));

jest.mock('../paysimpleChargeLedgerService', () => ({
  loadLinks: jest.fn(),
}));

const query = sequelize.query as jest.Mock;
const links = loadLinks as jest.Mock;

/**
 * These tests exist because of a silent production error, not for coverage.
 *
 * The first version of `appOriginatedScheduleIds` read one column,
 * `subscriptions.paysimple_schedule_id`. Our own app NULLs that column immediately after
 * it suspends a schedule, so every membership we ever cancelled dropped out of the app
 * set and was scored as part of the legacy DA book. On 2026-12-08 the query returned 9
 * ids where 14 were provably ours, and $481/mo of membership cash was sitting on the
 * legacy revenue line, which is the exact double-count the module was written to stop.
 *
 * Nothing failed. The query was valid, the set was non-empty, and the number it produced
 * was plausible. That is the failure mode these tests are aimed at: a scope that is
 * wrong, not a query that is broken.
 */
describe('appOriginatedScheduleIds', () => {
  beforeEach(() => {
    query.mockReset();
    links.mockReset();
  });

  it('asks both tables, not just the live subscription column', () => {
    // The regression test for the whole bug. If a future edit narrows this back to
    // subscriptions alone, the SQL loses the second source and this fails.
    query.mockResolvedValue([]);
    return appOriginatedScheduleIds().then(() => {
      const sql = String(query.mock.calls[0][0]);
      expect(sql).toContain('subscriptions');
      expect(sql).toContain('paysimple_charges');
    });
  });

  it('counts a charge as proof of origin only when a subscription linked it', () => {
    // A row in paysimple_charges proves our app linked ONE CHARGE, not that it created
    // the schedule. Schedule 3988812 bills the $250 legacy price, collected six times,
    // and had exactly one of those linked through an enrollment payment. Claiming the
    // schedule would move a legacy customer into the membership column.
    query.mockResolvedValue([]);
    return appOriginatedScheduleIds().then(() => {
      const sql = String(query.mock.calls[0][0]);
      expect(sql).toContain("link_source IN ('schedule', 'subscription')");
    });
  });

  it('returns strings, because PaySimple sends schedule ids as numbers', () => {
    // A Set of numbers tested against a string id matches nothing, and a scope check that
    // matches nothing reports the entire account as legacy without erroring.
    query.mockResolvedValue([{ schedule_id: 4511892 }, { schedule_id: ' 4511894 ' }]);
    return appOriginatedScheduleIds().then((ids) => {
      expect(ids.has('4511892')).toBe(true);
      expect(ids.has('4511894')).toBe(true);
      expect(ids.size).toBe(2);
    });
  });

  it('throws instead of returning an empty set when the query fails', () => {
    // An empty set silently folds our own charges into the legacy figure. A thrown error
    // stops the measurement, which is the outcome that cannot be mistaken for a result.
    query.mockRejectedValue(new Error('connection refused'));
    return expect(appOriginatedScheduleIds()).rejects.toThrow('connection refused');
  });
});

describe('appOriginatedPaymentIds', () => {
  beforeEach(() => {
    query.mockReset();
    links.mockReset();
  });

  it('keeps payment links and drops schedule links', () => {
    // The two halves of the scope-by-origin rule are applied to different things: this
    // one excludes a single charge, the other excludes a whole schedule. Mixing a
    // schedule id into the payment set would drop an unrelated charge that happened to
    // share the number.
    links.mockResolvedValue([
      { kind: 'payment', id: '156500505', enrollmentId: 'e1', subscriptionId: null, source: 'enrollment' },
      { kind: 'schedule', id: '4511892', enrollmentId: 'e2', subscriptionId: 's2', source: 'schedule' },
      { kind: 'payment', id: '158375616', enrollmentId: 'e3', subscriptionId: 's3', source: 'subscription' },
    ]);
    return appOriginatedPaymentIds().then((ids) => {
      expect([...ids].sort()).toEqual(['156500505', '158375616']);
    });
  });

  it('ignores the empty and zero ids a left join leaves behind', () => {
    // loadLinks builds its rows from several UNIONed sources, and a substring match that
    // finds nothing yields an empty string rather than no row. An empty id in the set
    // would match every charge whose id failed to parse.
    links.mockResolvedValue([
      { kind: 'payment', id: '', enrollmentId: 'e1', subscriptionId: null, source: 'manual' },
      { kind: 'payment', id: '0', enrollmentId: 'e2', subscriptionId: null, source: 'manual' },
      { kind: 'payment', id: '  158375616  ', enrollmentId: 'e3', subscriptionId: null, source: 'manual' },
    ]);
    return appOriginatedPaymentIds().then((ids) => {
      expect([...ids]).toEqual(['158375616']);
    });
  });

  it('throws rather than reporting no app payments at all', () => {
    links.mockRejectedValue(new Error('links query failed'));
    return expect(appOriginatedPaymentIds()).rejects.toThrow('links query failed');
  });
});
