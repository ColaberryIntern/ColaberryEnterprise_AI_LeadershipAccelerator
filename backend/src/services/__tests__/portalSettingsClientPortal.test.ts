/**
 * EP1.7 settings.account.client_portal: an invited colleague (not a manager) of a company whose portal is
 * open gets enabled true so sign-in lands them on /ai-project, while account.org (the managed-org view the
 * manager navigation reads) stays null for them, so they never become a manager. Switch off, or any failure
 * of the lookup, reads as closed (the usual landing).
 */
const mockPortalStatus = jest.fn();
jest.mock('../clientPortal/clientPortalSwitch', () => ({ portalStatusFor: (...a: unknown[]) => mockPortalStatus(...a) }));
jest.mock('../../models', () => ({
  Enrollment: { findByPk: jest.fn() }, OnboardingProfile: {}, Cohort: {},
  Organization: { findOne: jest.fn(), findByPk: jest.fn() },
  OrgMember: { findOne: jest.fn() },
}));

import { Enrollment, Organization, OrgMember } from '../../models';
import { getSettings } from '../portalSettingsService';

const member = { id: 'e-member', full_name: 'Dana Reyes', email: 'dana@client.test', onboardingProfile: null, cohort: null };

beforeEach(() => {
  jest.clearAllMocks();
  (Enrollment.findByPk as jest.Mock).mockResolvedValue(member);
  (Organization.findOne as jest.Mock).mockResolvedValue(null); // owns no company
  (OrgMember.findOne as jest.Mock).mockResolvedValue(null); // manages no company (role: 'manager' lookup)
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
});

describe('EP1.7 settings.account.client_portal', () => {
  it('invited member, portal open: client_portal enabled, still not a manager', async () => {
    mockPortalStatus.mockResolvedValue({ enabled: true, role: 'viewer' });
    const s = await getSettings('e-member');
    expect(s!.account.client_portal).toEqual({ enabled: true });
    expect(s!.account.org).toBeNull();
    expect(s!.account.is_org_manager).toBe(false);
    expect(mockPortalStatus).toHaveBeenCalledWith('e-member');
  });

  it('portal closed: enabled false', async () => {
    mockPortalStatus.mockResolvedValue({ enabled: false });
    expect((await getSettings('e-member'))!.account.client_portal).toEqual({ enabled: false });
  });

  it('a failed lookup reads as closed (the usual landing), never an error page', async () => {
    mockPortalStatus.mockRejectedValue(new Error('db down'));
    expect((await getSettings('e-member'))!.account.client_portal).toEqual({ enabled: false });
  });
});
