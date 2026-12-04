import { resolveRecipientEnrollment } from '../recipientEnrollment';

const mockEnrollmentFindOne = jest.fn();
const mockEnrollmentFindByPk = jest.fn();
const mockLeadFindByPk = jest.fn();

jest.mock('../../../models/Enrollment', () => ({
  __esModule: true,
  default: {
    findOne: (...a: unknown[]) => mockEnrollmentFindOne(...a),
    findByPk: (...a: unknown[]) => mockEnrollmentFindByPk(...a),
  },
}));

jest.mock('../../../models', () => ({
  __esModule: true,
  Lead: { findByPk: (...a: unknown[]) => mockLeadFindByPk(...a) },
}));

const ENROLLMENT = 'ee0f02b7-49f8-41ab-a30a-49e0229a7a83';

beforeEach(() => {
  jest.clearAllMocks();
  mockEnrollmentFindOne.mockResolvedValue(null);
  mockEnrollmentFindByPk.mockResolvedValue(null);
  mockLeadFindByPk.mockResolvedValue(null);
});

describe('the lookup is real, so the null cases below mean something', () => {
  it('CONTROL - a lead with an enrollment resolves to it', async () => {
    // If this returned null, every "returns null" assertion in this file would pass
    // while proving only that the function always returns null.
    mockEnrollmentFindOne.mockResolvedValueOnce({ id: ENROLLMENT });
    await expect(resolveRecipientEnrollment('lead:25256')).resolves.toEqual({
      enrollment_id: ENROLLMENT,
    });
  });

  it('queries on the lead FK, not on something that happens to be truthy', async () => {
    mockEnrollmentFindOne.mockResolvedValueOnce({ id: ENROLLMENT });
    await resolveRecipientEnrollment('lead:25256');
    expect(mockEnrollmentFindOne).toHaveBeenCalledWith(
      expect.objectContaining({ where: { lead_id: 25256 } }),
    );
  });
});

describe('refs that have no account to open', () => {
  it.each([
    ['org_member:7c0f1a2b', 'org members are staff identities, not portal accounts'],
    ['visitor:abc123', 'a visitor has not even a lead row'],
    ['owner-ali', 'not a ref at all - selfHealingBrief writes this literal'],
    ['lead:', 'prefix with no id'],
    ['lead:not-a-number', 'non-numeric lead id'],
    ['enrollment:not-a-uuid', 'malformed enrollment id'],
    ['', 'empty'],
    [':25256', 'no kind'],
  ])('%s returns null (%s)', async (ref) => {
    await expect(resolveRecipientEnrollment(ref)).resolves.toEqual({ enrollment_id: null });
  });

  it('does not query at all for a ref it cannot use', async () => {
    await resolveRecipientEnrollment('visitor:abc123');
    expect(mockEnrollmentFindOne).not.toHaveBeenCalled();
    expect(mockEnrollmentFindByPk).not.toHaveBeenCalled();
    expect(mockLeadFindByPk).not.toHaveBeenCalled();
  });

  it('a lead with no enrollment and no address is null, and does not fall back to a blank email', async () => {
    // The fallback must never become "find any enrollment whose email is empty", which
    // would hand the reviewer somebody else's account.
    mockLeadFindByPk.mockResolvedValueOnce({ email: '' });
    await expect(resolveRecipientEnrollment('lead:25256')).resolves.toEqual({ enrollment_id: null });
    // One call only: the FK attempt. The email attempt must not have been made.
    expect(mockEnrollmentFindOne).toHaveBeenCalledTimes(1);
  });

  it('a lead whose stored address is not an address does not reach the email query', async () => {
    mockLeadFindByPk.mockResolvedValueOnce({ email: 'null' });
    await expect(resolveRecipientEnrollment('lead:25256')).resolves.toEqual({ enrollment_id: null });
    expect(mockEnrollmentFindOne).toHaveBeenCalledTimes(1);
  });
});

describe('the email fallback, for a lead whose FK was never backfilled', () => {
  it('finds the enrollment by the lead address when the FK misses', async () => {
    mockEnrollmentFindOne
      .mockResolvedValueOnce(null)                 // the FK attempt
      .mockResolvedValueOnce({ id: ENROLLMENT });  // the email attempt
    mockLeadFindByPk.mockResolvedValueOnce({ email: 'Someone@Example.com' });

    await expect(resolveRecipientEnrollment('lead:25256')).resolves.toEqual({
      enrollment_id: ENROLLMENT,
    });
    expect(mockEnrollmentFindOne).toHaveBeenCalledTimes(2);
  });

  it('matches the address case-insensitively rather than with a LIKE', async () => {
    // `_` is an ordinary character in an address and a WILDCARD in LIKE, so an iLike
    // lookup for a_b@x.com would also match axb@x.com. Offering an admin the wrong
    // person's account is the failure this guards.
    mockEnrollmentFindOne.mockResolvedValueOnce({ id: ENROLLMENT });
    await resolveRecipientEnrollment('email:A_B@Example.com');

    const [arg] = mockEnrollmentFindOne.mock.calls[0] as [Record<string, unknown>];
    expect(JSON.stringify(arg)).not.toMatch(/iLike|\bLIKE\b/i);
  });
});

describe('an enrollment ref is confirmed, not trusted', () => {
  it('returns the id when the enrollment exists', async () => {
    mockEnrollmentFindByPk.mockResolvedValueOnce({ id: ENROLLMENT });
    await expect(resolveRecipientEnrollment(`enrollment:${ENROLLMENT}`)).resolves.toEqual({
      enrollment_id: ENROLLMENT,
    });
  });

  it('returns null when the referenced enrollment is gone', async () => {
    // Passing it straight through would offer a button that 404s on click.
    mockEnrollmentFindByPk.mockResolvedValueOnce(null);
    await expect(resolveRecipientEnrollment(`enrollment:${ENROLLMENT}`)).resolves.toEqual({
      enrollment_id: null,
    });
  });
});
