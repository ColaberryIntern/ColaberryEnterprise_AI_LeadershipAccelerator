/**
 * Stop guard R5 (verifier finding): the admin bulk Open House sync loops over an
 * Eventbrite attendee list and creates an Explorer enrollment for each. The welcome
 * those enrollments send must be an AUTOMATED send, so a kill-switch stop holds it.
 * A person's own sign-up through the same function keeps the default ('login').
 */

const recordset = [
  { EventId: 'e1', AttendeeName: 'A One', Email: 'a1@example.test', PhoneNumber: null, OrderId: 'o1', CreatedDate: new Date() },
  { EventId: 'e1', AttendeeName: 'B Two', Email: 'b2@example.test', PhoneNumber: null, OrderId: 'o2', CreatedDate: new Date() },
];

jest.mock('mssql', () => {
  const request = () => {
    const r: { input: () => typeof r; query: () => Promise<{ recordset: typeof recordset }> } = {
      input: () => r,
      query: async () => ({ recordset }),
    };
    return r;
  };
  return {
    VarChar: 'VarChar',
    ConnectionPool: jest.fn().mockImplementation(() => ({
      connect: jest.fn().mockResolvedValue(undefined),
      request,
      close: jest.fn().mockResolvedValue(undefined),
    })),
  };
});

jest.mock('../../config/env', () => ({
  env: { mssqlHost: 'h.example.test', mssqlUser: 'u', mssqlPassword: 'p', mssqlDatabase: 'd' },
}));

jest.mock('../enrollmentService', () => ({
  createExplorerEnrollment: jest.fn().mockResolvedValue({ enrollment: {}, created: true, cohort_id: 'c1' }),
}));

import { createExplorerEnrollment } from '../enrollmentService';
import { syncOpenHouseExplorers } from '../openHouseOnboardingService';

const mocked = createExplorerEnrollment as jest.MockedFunction<typeof createExplorerEnrollment>;

describe('admin Open House sync: welcome purpose', () => {
  beforeEach(() => mocked.mockClear());

  it('creates every attendee with welcomePurpose automated', async () => {
    const summary = await syncOpenHouseExplorers({ dryRun: false, eventId: 'e1' });
    expect(summary.created).toBe(2);
    expect(mocked).toHaveBeenCalledTimes(2);
    for (const call of mocked.mock.calls) {
      expect(call[0].welcomePurpose).toBe('automated');
    }
  });

  it('a dry run creates nothing and sends nothing', async () => {
    const summary = await syncOpenHouseExplorers({ eventId: 'e1' });
    expect(summary.dryRun).toBe(true);
    expect(mocked).not.toHaveBeenCalled();
  });
});
