/**
 * EI2.1: the client's screen, read only, is the company OWNER's view (that is how the client site maps a sign-in
 * to its company), through the same read-only token as the student "View as", landing on the client site.
 */
const mockOrg = jest.fn();
const mockUrl = jest.fn();
jest.mock('../../../models/Organization', () => ({ __esModule: true, default: { findByPk: (...a: any[]) => mockOrg(...a) } }));
jest.mock('../../acceleratorService', () => ({ getReadOnlyViewAsUrl: (...a: any[]) => mockUrl(...a) }));

import { clientViewAsUrl, CLIENT_LANDING } from '../enterpriseClientViewAs';

const org = (owner: string | null) => ({ get: (k: string) => (k === 'owner_enrollment_id' ? owner : undefined) });
const RO = 'https://enterprise.colaberry.ai/portal/view-as#t=RO.TOKEN.X';

beforeEach(() => {
  jest.resetAllMocks();
  mockOrg.mockResolvedValue(org('enr-owner'));
  mockUrl.mockResolvedValue(RO);
});

it('happy: the owner\'s read-only view, attributed to the admin, landing on the client site', async () => {
  const v = await clientViewAsUrl({ org_id: 'org-1' }, 'ali@colaberry.com');
  expect(v).toEqual({ ok: true, url: `${RO}&next=%2Fportal%2Fclient` });
  expect(mockOrg).toHaveBeenCalledWith('org-1');
  expect(mockUrl).toHaveBeenCalledWith('enr-owner', 'ali@colaberry.com');
  expect(CLIENT_LANDING).toBe('/portal/client');
});

it('no business account: refused with a sentence, nothing looked up or minted', async () => {
  const v = await clientViewAsUrl({ org_id: null }, 'ali@colaberry.com');
  expect(v).toMatchObject({ ok: false, reason: 'no_account' });
  expect(mockOrg).not.toHaveBeenCalled();
  expect(mockUrl).not.toHaveBeenCalled();
});

it.each([
  ['the account row is gone', null, 'no_account'],
  ['the account has no owner', org(null), 'no_owner'],
])('%s: refused (%s), nothing minted', async (_n, row, reason) => {
  mockOrg.mockResolvedValue(row);
  const v = await clientViewAsUrl({ org_id: 'org-1' }, 'ali@colaberry.com');
  expect(v).toMatchObject({ ok: false, reason });
  expect(mockUrl).not.toHaveBeenCalled();
});

it('the owner enrollment is missing: refused, not a broken link', async () => {
  mockUrl.mockResolvedValue(null);
  expect(await clientViewAsUrl({ org_id: 'org-1' }, 'a@b.test')).toMatchObject({ ok: false, reason: 'no_owner' });
});

it('a database error is thrown to the caller (the route logs it)', async () => {
  mockOrg.mockRejectedValue(new Error('db down'));
  await expect(clientViewAsUrl({ org_id: 'org-1' }, 'a@b.test')).rejects.toThrow('db down');
});

it('idempotent: asking twice gives the same answer shape', async () => {
  expect(await clientViewAsUrl({ org_id: 'org-1' }, 'a@b.test')).toEqual(await clientViewAsUrl({ org_id: 'org-1' }, 'a@b.test'));
});
