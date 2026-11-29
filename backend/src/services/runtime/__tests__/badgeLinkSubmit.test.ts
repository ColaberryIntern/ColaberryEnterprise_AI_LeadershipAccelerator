/**
 * Storage tests for submitBadgeLink / getBadgeLinkStatus.
 *
 * Kept SEPARATE from badgeLinkService.test.ts on purpose: that file tests pure
 * rules and mocks nothing, and mixing mocked models into it would cost that
 * property. The models are mocked here following the pattern in
 * progressionService.capeNonFatal.test.ts.
 *
 * What these pin, in order of what would hurt most if it broke:
 *   1. Submitting a link does NOT complete the card (no progression import).
 *   2. Replaying the same submission leaves the same end state, and
 *      first_submitted_at survives, so replays cannot rewrite history.
 *   3. A bad paste writes nothing at all.
 *   4. A failed write is reported, not swallowed.
 */
import TimelineCard from '../../../models/TimelineCard';
import TimelineCardProgress from '../../../models/TimelineCardProgress';
import { submitBadgeLink, getBadgeLinkStatus, UNVERIFIED_LINK, ACADEMY_BADGE_HOST } from '../badgeLinkService';

jest.mock('../../../models/TimelineCard', () => ({ __esModule: true, default: { findByPk: jest.fn() } }));
jest.mock('../../../models/TimelineCardProgress', () => ({
  __esModule: true,
  default: { findOrCreate: jest.fn(), findOne: jest.fn() },
}));

const findByPk = TimelineCard.findByPk as unknown as jest.Mock;
const findOrCreate = TimelineCardProgress.findOrCreate as unknown as jest.Mock;
const findOne = TimelineCardProgress.findOne as unknown as jest.Mock;

const CARD = 'card-1';
const ENROLL = 'enroll-1';
const LINK = `https://${ACADEMY_BADGE_HOST}/verify/aB3dEf9h-kLmNoP_qR2`;

/** A progress row whose `update` mutates its own evidence, like Sequelize's. */
function progressRow(evidence: any = null) {
  const row: any = {
    evidence,
    update: jest.fn(async (patch: any) => {
      Object.assign(row, patch);
      return row;
    }),
  };
  return row;
}

beforeEach(() => {
  jest.clearAllMocks();
  findByPk.mockResolvedValue({ id: CARD, metadata: { course: { name: 'Claude Code 101' } } });
});

describe('submitBadgeLink', () => {
  it('stores the validated link marked as never inspected', async () => {
    const row = progressRow();
    findOrCreate.mockResolvedValue([row, true]);

    const out = await submitBadgeLink(ENROLL, CARD, LINK);

    expect(out.url).toBe(LINK);
    expect(out.verification).toBe(UNVERIFIED_LINK);
    expect(row.update).toHaveBeenCalledTimes(1);
    expect(row.update.mock.calls[0][0].evidence.badge_link.url).toBe(LINK);
  });

  it('normalizes before storing, so tracking parameters never reach the database', async () => {
    const row = progressRow();
    findOrCreate.mockResolvedValue([row, true]);

    await submitBadgeLink(ENROLL, CARD, `${LINK}?utm_source=email#x`);

    const stored = row.update.mock.calls[0][0].evidence.badge_link.url;
    expect(stored).toBe(LINK);
    expect(stored).not.toContain('utm_source');
  });

  it('preserves other evidence on the row', async () => {
    const row = progressRow({ certificate: { file: 'badge.png', verified: true } });
    findOrCreate.mockResolvedValue([row, true]);

    await submitBadgeLink(ENROLL, CARD, LINK);

    const evidence = row.update.mock.calls[0][0].evidence;
    expect(evidence.certificate).toEqual({ file: 'badge.png', verified: true });
    expect(evidence.badge_link.url).toBe(LINK);
  });

  it('is idempotent: replaying the same link keeps first_submitted_at', async () => {
    const first = progressRow();
    findOrCreate.mockResolvedValue([first, true]);
    const one = await submitBadgeLink(ENROLL, CARD, LINK);

    // Second run sees the row the first run wrote.
    const second = progressRow(first.evidence);
    findOrCreate.mockResolvedValue([second, false]);
    const two = await submitBadgeLink(ENROLL, CARD, LINK);

    expect(two.url).toBe(one.url);
    expect(two.first_submitted_at).toBe(one.first_submitted_at);
  });

  it('keeps first_submitted_at when the student replaces the link', async () => {
    const existing = progressRow({
      badge_link: { url: LINK, verification: UNVERIFIED_LINK, first_submitted_at: '2026-01-01T00:00:00.000Z' },
    });
    findOrCreate.mockResolvedValue([existing, false]);

    const other = `https://${ACADEMY_BADGE_HOST}/verify/zZ9yY8xX-wWvVuUtT`;
    const out = await submitBadgeLink(ENROLL, CARD, other);

    expect(out.url).toBe(other);
    expect(out.first_submitted_at).toBe('2026-01-01T00:00:00.000Z');
  });

  it('writes nothing when the link is invalid', async () => {
    const row = progressRow();
    findOrCreate.mockResolvedValue([row, true]);

    // The private badge page: the most likely wrong paste.
    await expect(submitBadgeLink(ENROLL, CARD, `https://${ACADEMY_BADGE_HOST}/badges/aB3dEf9h-kLmNoP_qR2`))
      .rejects.toThrow(/Copy link/);

    expect(findOrCreate).not.toHaveBeenCalled();
    expect(row.update).not.toHaveBeenCalled();
  });

  it('reports a failed write instead of swallowing it', async () => {
    // The certificate path swallows evidence-write failures because a verdict
    // already stands. Here the stored link IS the result, so a student must
    // never be told it saved when it did not.
    const row = progressRow();
    row.update.mockRejectedValue(new Error('database is down'));
    findOrCreate.mockResolvedValue([row, true]);

    await expect(submitBadgeLink(ENROLL, CARD, LINK)).rejects.toThrow(/database is down/);
  });

  it('rejects a card that is not a Claude Academy course card', async () => {
    findByPk.mockResolvedValue({ id: CARD, metadata: {} });
    await expect(submitBadgeLink(ENROLL, CARD, LINK)).rejects.toThrow(/does not take/);
    expect(findOrCreate).not.toHaveBeenCalled();
  });

  it('404s on a card that does not exist', async () => {
    findByPk.mockResolvedValue(null);
    await expect(submitBadgeLink(ENROLL, CARD, LINK)).rejects.toMatchObject({ status: 404 });
  });
});

describe('getBadgeLinkStatus', () => {
  it('returns an empty status when nothing was submitted', async () => {
    findOne.mockResolvedValue(null);
    expect(await getBadgeLinkStatus(ENROLL, CARD)).toEqual({
      url: null, verification: null, first_submitted_at: null, last_submitted_at: null,
    });
  });

  it('returns an empty status when the row has other evidence but no link', async () => {
    findOne.mockResolvedValue({ evidence: { certificate: { verified: true } } });
    expect((await getBadgeLinkStatus(ENROLL, CARD)).url).toBeNull();
  });

  it('returns the stored link', async () => {
    findOne.mockResolvedValue({
      evidence: { badge_link: { url: LINK, first_submitted_at: '2026-02-02T00:00:00.000Z' } },
    });
    const s = await getBadgeLinkStatus(ENROLL, CARD);
    expect(s.url).toBe(LINK);
    expect(s.verification).toBe(UNVERIFIED_LINK);
    expect(s.first_submitted_at).toBe('2026-02-02T00:00:00.000Z');
  });

  it('never reports a verification state it did not earn', async () => {
    // Even if something wrote an optimistic marker, the reader states only what
    // is true: the destination was not inspected.
    findOne.mockResolvedValue({ evidence: { badge_link: { url: LINK, verification: 'verified' } } });
    expect((await getBadgeLinkStatus(ENROLL, CARD)).verification).toBe(UNVERIFIED_LINK);
  });
});
