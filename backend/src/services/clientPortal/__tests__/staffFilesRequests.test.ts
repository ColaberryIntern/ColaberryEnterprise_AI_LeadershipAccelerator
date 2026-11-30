/**
 * EP1.5 staff requests and files: one company only, idempotent create, a share is internal unless ticked,
 * a foreign file or request id is 404, an admin id that is not a UUID is not stored.
 */
const mockQuery = jest.fn();
const mockReqFindOne = jest.fn();
const mockReqDestroy = jest.fn();
const mockFileFindOne = jest.fn();
const mockStaffRead = jest.fn();
const mockStore = jest.fn();
jest.mock('../../../config/database', () => ({ sequelize: { query: (...a: unknown[]) => mockQuery(...a) } }));
jest.mock('../../../models', () => ({
  ClientRequest: { findOne: (...a: unknown[]) => mockReqFindOne(...a), destroy: (...a: unknown[]) => mockReqDestroy(...a) },
  ClientFile: { findOne: (...a: unknown[]) => mockFileFindOne(...a) },
}));
jest.mock('../clientPortalReads', () => ({ staffRead: (...a: unknown[]) => mockStaffRead(...a) }));
jest.mock('../clientPortalFiles', () => {
  class PortalFileRefused extends Error { constructor(readonly code: string, message: string, readonly status = 400) { super(message); } }
  return { storePortalFile: (...a: unknown[]) => mockStore(...a), PortalFileRefused, storedPath: (o: string, n: string) => `/vol/${o}/${n}` };
});

/* eslint-disable import/first */
import { createRequestSchema, createRequest, updateRequest, deleteRequest, RequestNotFound } from '../staffRequests';
import { setFileVisibility, staffDownload, staffShare, listFiles } from '../staffFiles';
/* eslint-enable import/first */

const ORG = 'org-a';
const model = (v: Record<string, unknown>) => ({ get: (k: string) => v[k], update: jest.fn(async (c: Record<string, unknown>) => Object.assign(v, c)) });
const REQ = { id: 'r1', title: 'Pay apps', detail: null, owner_name: 'Dana', due_on: '2026-12-04', status: 'open', client_visible: false };
const UP = { tmpPath: '/tmp/x', originalName: 'scope.pdf', size: 5 };

beforeEach(() => jest.clearAllMocks());

describe('EP1.5 staff requests', () => {
  it('input rules', () => {
    expect(createRequestSchema.safeParse({ title: 'Pay apps', ownerName: 'Dana', dueOn: '2026-12-04', clientVisible: true }).success).toBe(true);
    for (const bad of [{}, { title: '' }, { title: 'x', dueOn: '2026-13-01' }, { title: 'x', status: 'lost' }, { title: 'x', org_id: 'evil' }]) {
      expect(createRequestSchema.safeParse(bad).success).toBe(false);
    }
  });

  it('create is internal by default and idempotent on the key', async () => {
    mockQuery.mockResolvedValueOnce([{ id: 'r1' }]);
    mockReqFindOne.mockResolvedValue(model(REQ));
    expect((await createRequest(ORG, { title: 'Pay apps', clientKey: 'k' })).created).toBe(true);
    expect(mockQuery.mock.calls[0][1].replacements).toMatchObject({ orgId: ORG, clientVisible: false, status: 'open' });
    expect(mockQuery.mock.calls[0][0]).toMatch(/ON CONFLICT \(org_id, client_key\) WHERE client_key IS NOT NULL DO NOTHING/);
    mockQuery.mockResolvedValueOnce([]);
    expect((await createRequest(ORG, { title: 'Pay apps', clientKey: 'k' })).created).toBe(false);
    expect(mockReqFindOne.mock.calls[1][0].where).toEqual({ client_key: 'k', org_id: ORG });
  });

  it('update and delete only this company\'s request; otherwise 404', async () => {
    const r = model({ ...REQ });
    mockReqFindOne.mockResolvedValueOnce(r);
    await updateRequest(ORG, 'r1', { status: 'accepted' });
    expect(mockReqFindOne.mock.calls[0][0].where).toEqual({ id: 'r1', org_id: ORG });
    expect(r.update.mock.calls[0][0]).toMatchObject({ status: 'accepted' });
    mockReqFindOne.mockResolvedValueOnce(null);
    await expect(updateRequest(ORG, 'foreign', { status: 'accepted' })).rejects.toBeInstanceOf(RequestNotFound);
    mockReqDestroy.mockResolvedValueOnce(0);
    await expect(deleteRequest(ORG, 'foreign')).rejects.toBeInstanceOf(RequestNotFound);
    expect(mockReqDestroy.mock.calls[0][0].where).toEqual({ id: 'foreign', org_id: ORG });
  });
});

describe('EP1.5 staff files', () => {
  it('list is company-scoped and includes internal files', async () => {
    mockStaffRead.mockResolvedValue([model({ id: 'f1', original_name: 'a.pdf', size_bytes: '5', mime: 'application/pdf', direction: 'to_client', request_id: null, client_visible: false, created_at: '2026-12-01T00:00:00Z' })]);
    const files = await listFiles(ORG);
    expect(mockStaffRead.mock.calls[0][1]).toBe(ORG);
    expect(files[0]).toMatchObject({ id: 'f1', clientVisible: false, byClient: false });
  });

  it('visibility and download only for this company\'s file; otherwise 404', async () => {
    const f = model({ id: 'f1', original_name: 'a.pdf', size_bytes: 5, mime: 'application/pdf', direction: 'to_client', request_id: null, client_visible: false, created_at: '2026-12-01T00:00:00Z', stored_name: 's.pdf' });
    mockFileFindOne.mockResolvedValueOnce(f);
    expect((await setFileVisibility(ORG, 'f1', true)).clientVisible).toBe(true);
    expect(mockFileFindOne.mock.calls[0][0].where).toEqual({ id: 'f1', org_id: ORG });
    mockFileFindOne.mockResolvedValueOnce(null);
    await expect(staffDownload(ORG, 'foreign')).rejects.toMatchObject({ status: 404 });
  });

  it('share: to the client, internal unless ticked, request must be the company\'s, non-UUID admin id not stored', async () => {
    mockStore.mockResolvedValue({ created: true, file: { id: 'f1' } });
    await staffShare(ORG, 'not-a-uuid', UP, { requestId: null, clientVisible: false });
    expect(mockStore).toHaveBeenCalledWith(ORG, UP, { direction: 'to_client', requestId: null, clientVisible: false, uploadedByEnrollmentId: null, uploadedByAdminId: null });
    mockReqFindOne.mockResolvedValueOnce(null);
    await expect(staffShare(ORG, null, UP, { requestId: 'foreign', clientVisible: true })).rejects.toMatchObject({ status: 404 });
    expect(mockReqFindOne.mock.calls[0][0].where).toEqual({ id: 'foreign', org_id: ORG });
    expect(mockStore).toHaveBeenCalledTimes(1);
  });
});
