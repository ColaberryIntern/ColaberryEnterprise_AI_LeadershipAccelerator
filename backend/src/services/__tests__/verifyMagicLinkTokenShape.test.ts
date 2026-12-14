/**
 * 2026-12-10: GET /api/portal/verify?token=EXAMPLE answered 500 "Internal server error", because
 * portal_token is a UUID column and Postgres throws on any other string before a row is looked
 * at. A cut-off or mangled link from an email client is just an invalid link: verifyMagicLink now
 * returns null (the controller answers 401) without querying.
 */
const mockFindOne = jest.fn();
jest.mock('../../models', () => ({
  Enrollment: { findOne: (...a: unknown[]) => mockFindOne(...a) },
  Cohort: {}, LiveSession: {}, AttendanceRecord: {}, AssignmentSubmission: {}, CommunityRoom: {}, CommunityMember: {},
}));
jest.mock('../emailService', () => ({ sendPortalMagicLink: jest.fn() }));

import { verifyMagicLink } from '../participantService';

beforeEach(() => mockFindOne.mockReset().mockResolvedValue(null));

describe('verifyMagicLink: a token that is not a UUID is invalid, not a server error', () => {
  it.each(['EXAMPLE', '', '356ae2f5-0000-4000-8000', '356ae2f5-0000-4000-8000-000000000000x', "x' OR 1=1 --"])(
    '%j -> null, and the database is never asked', async (token) => {
      await expect(verifyMagicLink(token)).resolves.toBeNull();
      expect(mockFindOne).not.toHaveBeenCalled();
    },
  );

  it('a UUID-shaped token is still looked up (unknown -> null)', async () => {
    await expect(verifyMagicLink('356ae2f5-0000-4000-8000-000000000000')).resolves.toBeNull();
    expect(mockFindOne).toHaveBeenCalledTimes(1);
  });

  it('upper-case UUIDs are accepted, as Postgres accepts them', async () => {
    await verifyMagicLink('356AE2F5-0000-4000-8000-000000000000');
    expect(mockFindOne).toHaveBeenCalledTimes(1);
  });
});
