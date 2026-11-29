/** W41: the business account summary on the admin Enterprise Client page. */
const mockFindByPk = jest.fn();
const mockCount = jest.fn();
jest.mock('../../../models', () => ({
  Organization: { findByPk: (...a: any[]) => mockFindByPk(...a) },
  OrgMember: { count: (...a: any[]) => mockCount(...a) },
}));

import { businessAccountFor } from '../enterpriseClientBusinessAccount';

beforeEach(() => {
  jest.resetAllMocks();
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
});

describe('businessAccountFor', () => {
  it('no link yet: null, and nothing is read', async () => {
    expect(await businessAccountFor(null)).toBeNull();
    expect(mockFindByPk).not.toHaveBeenCalled();
  });

  it('a linked account: name, status, roster size and the admin link', async () => {
    mockFindByPk.mockResolvedValue({ id: 'org-1', name: 'Acme Co', status: 'active' });
    mockCount.mockResolvedValue(3);
    expect(await businessAccountFor('org-1')).toEqual({ id: 'org-1', name: 'Acme Co', status: 'active', members: 3, adminUrl: '/admin/business-accounts/org-1' });
    expect(mockCount).toHaveBeenCalledWith({ where: { org_id: 'org-1' } });
  });

  it('an account that no longer exists: null', async () => {
    mockFindByPk.mockResolvedValue(null);
    expect(await businessAccountFor('org-gone')).toBeNull();
  });

  it('a read failure: null and a logged class, never a thrown error', async () => {
    mockFindByPk.mockRejectedValue(Object.assign(new Error('db'), { name: 'ConnectionError' }));
    expect(await businessAccountFor('org-1')).toBeNull();
    expect(String((console.error as jest.Mock).mock.calls[0][0])).toContain('ConnectionError');
  });
});
