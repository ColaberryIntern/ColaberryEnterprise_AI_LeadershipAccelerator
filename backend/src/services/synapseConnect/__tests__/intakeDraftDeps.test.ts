/**
 * defaultDraftDeps.loadPerson, the production wiring the other draft tests replace with a fake person (which is how a
 * card signup's blank company reached production unnoticed: prod-verify-R5-1.md item 6). The models and the managed
 * organization lookup are mocked; the wiring between them is what is under test.
 */
const findByPk = jest.fn();
const managedOrgFor = jest.fn();

jest.mock('../../../config/database', () => ({ sequelize: { query: jest.fn() } }));
jest.mock('../intakeDraft', () => ({ sequelizeDraftStore: {} }));
jest.mock('../../../models', () => ({ Enrollment: { findByPk: (...a: unknown[]) => findByPk(...a) } }));
jest.mock('../../portalSettingsService', () => ({ managedOrgFor: (...a: unknown[]) => managedOrgFor(...a) }));
jest.mock('../connectLog', () => ({ logConnect: jest.fn() }));

import { defaultDraftDeps } from '../intakeDraftDeps';
import { logConnect } from '../connectLog';

beforeEach(() => {
  findByPk.mockReset();
  managedOrgFor.mockReset();
  (logConnect as jest.Mock).mockReset();
});

describe('defaultDraftDeps.loadPerson', () => {
  it('a card signup (blank account company) gets the company it typed, from the organization it manages', async () => {
    findByPk.mockResolvedValue({ full_name: 'Connect Test', email: 'ali+connecttest@colaberry.com', company: '' });
    managedOrgFor.mockResolvedValue({ id: 'org-1', name: 'Live Check', has_real_name: true });
    await expect(defaultDraftDeps.loadPerson('enr-1')).resolves.toEqual({
      fullName: 'Connect Test', email: 'ali+connecttest@colaberry.com', company: 'Live Check',
    });
    expect(managedOrgFor).toHaveBeenCalledWith('enr-1');
  });

  it('a signup without a company (organization named after the person) leaves company blank', async () => {
    findByPk.mockResolvedValue({ full_name: 'Connect Test', email: 'a@b.co', company: '' });
    managedOrgFor.mockResolvedValue({ id: 'org-1', name: 'Connect Test', has_real_name: false });
    await expect(defaultDraftDeps.loadPerson('enr-1')).resolves.toMatchObject({ company: '' });
  });

  it('an account that already has a company keeps it and does not look up the organization', async () => {
    findByPk.mockResolvedValue({ full_name: 'Dana Reyes', email: 'dana@example.com', company: 'Reyes Builders' });
    await expect(defaultDraftDeps.loadPerson('enr-2')).resolves.toMatchObject({ company: 'Reyes Builders' });
    expect(managedOrgFor).not.toHaveBeenCalled();
  });

  it('no organization managed: blank company, no throw', async () => {
    findByPk.mockResolvedValue({ full_name: 'Sam', email: 's@x.co', company: '' });
    managedOrgFor.mockResolvedValue(null);
    await expect(defaultDraftDeps.loadPerson('enr-3')).resolves.toMatchObject({ company: '' });
  });

  it('an unknown enrollment is null, as before', async () => {
    findByPk.mockResolvedValue(null);
    await expect(defaultDraftDeps.loadPerson('nope')).resolves.toBeNull();
    expect(managedOrgFor).not.toHaveBeenCalled();
  });

  it('the organization lookup failing degrades to a blank company (draft still made) and logs a warning with its class', async () => {
    findByPk.mockResolvedValue({ full_name: 'Sam', email: 's@x.co', company: '' });
    managedOrgFor.mockRejectedValue(Object.assign(new Error('connection reset'), { name: 'SequelizeConnectionError' }));
    await expect(defaultDraftDeps.loadPerson('enr-4')).resolves.toEqual({ fullName: 'Sam', email: 's@x.co', company: '' });
    expect(logConnect).toHaveBeenCalledWith(expect.objectContaining({
      level: 'warn', event: 'synapse_connect_draft_company_lookup_failed', errorClass: 'SequelizeConnectionError', context: { enrollment_id: 'enr-4' },
    }));
  });
});
