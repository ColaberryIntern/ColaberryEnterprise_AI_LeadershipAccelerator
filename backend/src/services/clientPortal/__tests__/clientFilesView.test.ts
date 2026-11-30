/**
 * EP1.5 the client's Files and requests: walled reads grouped into requests / shared / uploads; an upload
 * may only answer one of the company's visible requests (anything else is 404 and nothing is stored); an
 * answered open request moves to submitted; a download only resolves the company's visible files.
 */
const mockClientRead = jest.fn();
const mockClientFindOne = jest.fn();
const mockSubmitted = jest.fn();
const mockStore = jest.fn();
jest.mock('../../../models', () => ({ ClientRequest: { name: 'ClientRequest' }, ClientFile: { name: 'ClientFile' } }));
jest.mock('../clientPortalReads', () => ({
  clientRead: (...a: unknown[]) => mockClientRead(...a),
  clientFindOne: (...a: unknown[]) => mockClientFindOne(...a),
  markRequestSubmitted: (...a: unknown[]) => mockSubmitted(...a),
}));
jest.mock('../clientPortalFiles', () => {
  class PortalFileRefused extends Error { constructor(readonly code: string, message: string, readonly status = 400) { super(message); } }
  return { storePortalFile: (...a: unknown[]) => mockStore(...a), PortalFileRefused, storedPath: (org: string, n: string) => `/vol/portal/${org}/${n}` };
});

/* eslint-disable import/first */
import { clientFilesScreen, clientUpload, clientDownload } from '../clientFilesView';
/* eslint-enable import/first */

const row = (v: Record<string, unknown>) => ({ get: (k: string) => v[k] });
const file = (over: Record<string, unknown>) => row({ id: 'f', original_name: 'x.pdf', size_bytes: '10', mime: 'application/pdf', created_at: '2026-12-01T10:00:00Z', request_id: null, direction: 'from_client', ...over });
const UP = { tmpPath: '/tmp/none', originalName: 'pay.pdf', size: 10 };

beforeEach(() => jest.clearAllMocks());

describe('EP1.5 clientFilesScreen', () => {
  it('groups walled rows: request files under their request, our shares, their loose uploads', async () => {
    mockClientRead.mockImplementation(async (m: { name: string }) => (m.name === 'ClientRequest'
      ? [row({ id: 'r1', title: 'Pay applications', detail: null, owner_name: 'Dana', due_on: '2026-12-04', status: 'open' })]
      : [file({ id: 'a', request_id: 'r1' }), file({ id: 'b', direction: 'to_client' }), file({ id: 'c' })]));
    const s = await clientFilesScreen('org-a');
    for (const c of mockClientRead.mock.calls) expect(c[1]).toBe('org-a');
    expect(s.requests[0]).toMatchObject({ id: 'r1', title: 'Pay applications', ownerName: 'Dana', files: [{ id: 'a', fromUs: false, size: 10 }] });
    expect(s.shared.map((f) => f.id)).toEqual(['b']);
    expect(s.uploads.map((f) => f.id)).toEqual(['c']);
  });
});

describe('EP1.5 clientUpload', () => {
  it('another company\'s or an internal request: 404, nothing stored, status untouched', async () => {
    mockClientFindOne.mockResolvedValue(null);
    await expect(clientUpload('org-a', 'e1', 'r-foreign', UP)).rejects.toMatchObject({ status: 404 });
    expect(mockClientFindOne.mock.calls[0].slice(1, 3)).toEqual(['org-a', { id: 'r-foreign' }]);
    expect(mockStore).not.toHaveBeenCalled();
    expect(mockSubmitted).not.toHaveBeenCalled();
  });

  const STORED = { id: 'f1', originalName: 'pay.pdf', size: 10, mime: 'application/pdf', requestId: 'r1', direction: 'from_client', clientVisible: true };

  it('answering a visible request: stored as theirs (visible), request marked submitted, only a client-safe view returned', async () => {
    mockClientFindOne.mockResolvedValue(row({ id: 'r1' }));
    mockStore.mockResolvedValue({ created: true, file: STORED });
    const r = await clientUpload('org-a', 'e1', 'r1', UP);
    expect(mockStore).toHaveBeenCalledWith('org-a', UP, { direction: 'from_client', requestId: 'r1', clientVisible: true, uploadedByEnrollmentId: 'e1', uploadedByAdminId: null });
    expect(mockSubmitted).toHaveBeenCalledWith('org-a', 'r1');
    expect(r).toEqual({ created: true, file: { id: 'f1', name: 'pay.pdf', size: 10, mime: 'application/pdf' } });
  });

  it('THE WALL on a duplicate: same bytes as an upload staff hid -> 409, nothing about that row leaks, request not marked sent', async () => {
    mockClientFindOne.mockResolvedValue(row({ id: 'r1' }));
    mockStore.mockResolvedValue({ created: false, file: { ...STORED, id: 'hidden-1', originalName: 'INTERNAL review.pdf', clientVisible: false } });
    const err = await clientUpload('org-a', 'e1', 'r1', UP).then(() => null, (e: Error & { status?: number }) => e);
    expect(err?.status).toBe(409);
    expect(String(err?.message)).not.toMatch(/hidden-1|INTERNAL/);
    expect(mockSubmitted).not.toHaveBeenCalled();
  });

  it('a loose upload (no request) touches no request', async () => {
    mockStore.mockResolvedValue({ created: true, file: { ...STORED, requestId: null } });
    await clientUpload('org-a', 'e1', null, UP);
    expect(mockClientFindOne).not.toHaveBeenCalled();
    expect(mockSubmitted).not.toHaveBeenCalled();
  });
});

describe('EP1.5 clientDownload', () => {
  it('resolves only through the wall; unknown or hidden is null', async () => {
    mockClientFindOne.mockResolvedValueOnce(null);
    expect(await clientDownload('org-a', 'f-hidden')).toBeNull();
    mockClientFindOne.mockResolvedValueOnce(row({ stored_name: 'u.pdf', original_name: 'pay.pdf', mime: 'application/pdf' }));
    expect(await clientDownload('org-a', 'f1')).toEqual({ path: '/vol/portal/org-a/u.pdf', name: 'pay.pdf', mime: 'application/pdf' });
    expect(mockClientFindOne.mock.calls[1].slice(1, 3)).toEqual(['org-a', { id: 'f1' }]);
  });
});
