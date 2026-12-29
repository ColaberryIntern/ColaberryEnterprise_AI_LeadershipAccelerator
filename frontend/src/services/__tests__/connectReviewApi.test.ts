/**
 * SC6.4: the review screen's test mocks this module, so the paths and bodies are pinned here. Only approveAndSend calls
 * the route that sends.
 */
const mockGet = jest.fn();
const mockPatch = jest.fn();
const mockPost = jest.fn();
jest.mock('../../utils/api', () => ({
  __esModule: true,
  default: { get: (...a: unknown[]) => mockGet(...a), patch: (...a: unknown[]) => mockPatch(...a), post: (...a: unknown[]) => mockPost(...a) },
}));

import { approveAndSend, approveDraft, getReview, saveDraft } from '../connectReviewApi';

const ID = 'c0de0000-0000-4000-8000-000000000001';
const URL = `/api/admin/connect/contacts/${ID}/card`;
beforeEach(() => { [mockGet, mockPatch, mockPost].forEach((m) => m.mockReset().mockResolvedValue({ data: {} })); });

describe('connectReviewApi', () => {
  it('Approve and send posts the revision and the To address on screen to approve-send, quietly', async () => {
    await approveAndSend(ID, 2, 'jordan@brightline.example');
    expect(mockPost).toHaveBeenCalledWith(`${URL}/approve-send`, { revision: 2, email: 'jordan@brightline.example' }, { quiet: true });
  });

  it('approve, read and save use their own paths and never approve-send', async () => {
    await approveDraft(ID, 1, null);
    await getReview(ID);
    await saveDraft(ID, 1, { subject: 'S', body: 'B' });
    expect(mockPost).toHaveBeenCalledWith(`${URL}/approve`, { revision: 1, email: null }, { quiet: true });
    expect(mockGet).toHaveBeenCalledWith(URL, { quiet: true });
    expect(mockPatch).toHaveBeenCalledWith(URL, { revision: 1, subject: 'S', body: 'B' }, { quiet: true });
  });
});
