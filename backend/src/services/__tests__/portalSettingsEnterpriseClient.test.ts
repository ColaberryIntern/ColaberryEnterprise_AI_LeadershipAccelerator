/** W45: is this business account an Enterprise Client (booked a demo pilot)? */
const mockCount = jest.fn();
jest.mock('../../models', () => ({
  Enrollment: {}, OnboardingProfile: {}, Cohort: {}, Organization: {}, OrgMember: {},
  EnterpriseIntake: { count: (...a: unknown[]) => mockCount(...a) },
}));

import { isEnterpriseClientOrg } from '../portalSettingsService';

beforeEach(() => {
  mockCount.mockReset();
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
});

describe('isEnterpriseClientOrg', () => {
  it('true when an intake is linked to the org', async () => {
    mockCount.mockResolvedValue(1);
    expect(await isEnterpriseClientOrg('org-1')).toBe(true);
    expect(mockCount).toHaveBeenCalledWith({ where: { org_id: 'org-1' } });
  });

  it('false for a business account with no intake (a /try signup)', async () => {
    mockCount.mockResolvedValue(0);
    expect(await isEnterpriseClientOrg('org-2')).toBe(false);
  });

  it('a failed lookup reads as not a client, never throws, and is logged', async () => {
    mockCount.mockRejectedValue(Object.assign(new Error('db'), { name: 'ConnectionError' }));
    expect(await isEnterpriseClientOrg('org-3')).toBe(false);
    expect(String((console.warn as jest.Mock).mock.calls[0][0])).toContain('ConnectionError');
  });
});
