/**
 * W49: every business profile starts in regular (classic) view, not only managers. The rule run for
 * real, models mocked: owner, manager or plain invited member all count; a learner with no company does not.
 */
jest.mock('../../models', () => ({
  Enrollment: { findByPk: jest.fn() }, OnboardingProfile: {}, Cohort: {},
  Organization: { findOne: jest.fn(), findByPk: jest.fn() },
  OrgMember: { findOne: jest.fn() },
}));

import { Organization, OrgMember } from '../../models';
import { belongsToBusinessAccount } from '../portalSettingsService';

const orgFindOne = Organization.findOne as jest.Mock;
const orgByPk = Organization.findByPk as jest.Mock;
const memberFindOne = OrgMember.findOne as jest.Mock;

beforeEach(() => {
  jest.clearAllMocks();
  orgFindOne.mockResolvedValue(null);
  memberFindOne.mockResolvedValue(null);
  orgByPk.mockResolvedValue({ id: 'org-1', name: 'Acme Co' });
});

describe('belongsToBusinessAccount', () => {
  it('the owner of a company account', async () => {
    orgFindOne.mockResolvedValue({ id: 'org-1', name: 'Acme Co' });
    expect(await belongsToBusinessAccount('owner')).toBe(true);
  });

  it('a plain invited member (the case isOrgManager missed)', async () => {
    memberFindOne.mockImplementation(async ({ where }: { where: Record<string, unknown> }) =>
      (where.role === 'manager' ? null : { id: 'm-1' }));
    expect(await belongsToBusinessAccount('member')).toBe(true);
  });

  it('a learner with no company account', async () => {
    expect(await belongsToBusinessAccount('learner')).toBe(false);
  });
});
