/**
 * recordWatchBeat — does watching a video mark the card started, and does the
 * lock still hold while it does?
 *
 * THE REPORTED BUG. A student watched part of a video and the card kept its
 * "Not started" pip. The row is created with status 'available' and the update
 * that saved the watch analytics never touched `status`, so the server could
 * know a card was 23% watched and still describe it as untouched.
 * TimelineCard.tsx has labelled 'in_progress' correctly for a while; it was
 * simply never handed the status.
 *
 * THE BUG THE OBVIOUS FIX WOULD HAVE ADDED. The watch route is
 * `requireParticipant` plus a rate limit, with no lock check, and both
 * `assertCardUnlocked` and the feed in timelineService stop evaluating the lock
 * for a row already 'in_progress'. So writing that status on a beat would have
 * let one POST permanently unlock any servable card, including week>0 behind
 * the paywall. The second describe block is the test that this cannot happen;
 * it is the reason the gate call exists in recordWatchBeat at all.
 */
jest.mock('../../timeline/networkVideoService', () => ({ getAssignedTestimonialDurationS: jest.fn() }));
jest.mock('../../timeline/podcastMediaService', () => ({ getAssignedPodcastDurationS: jest.fn() }));
jest.mock('../../timeline/timelineGatingService', () => ({ assertCardUnlocked: jest.fn() }));
jest.mock('../../../models/TimelineCard', () => ({ __esModule: true, default: { findByPk: jest.fn() } }));
jest.mock('../../../models/TimelineCardProgress', () => ({ __esModule: true, default: { findOrCreate: jest.fn() } }));
jest.mock('../../../models/CurriculumTypeDefinition', () => ({ __esModule: true, default: { findOne: jest.fn() } }));

import { recordWatchBeat } from '../watchProgressService';
import { assertCardUnlocked } from '../../timeline/timelineGatingService';
import TimelineCard from '../../../models/TimelineCard';
import TimelineCardProgress from '../../../models/TimelineCardProgress';
import CurriculumTypeDefinition from '../../../models/CurriculumTypeDefinition';

const mockFindCard = (TimelineCard as any).findByPk as jest.Mock;
const mockFindOrCreate = (TimelineCardProgress as any).findOrCreate as jest.Mock;
const mockTypeDef = (CurriculumTypeDefinition as any).findOne as jest.Mock;
const mockAssert = assertCardUnlocked as jest.Mock;

const CARD = {
  id: 'card-1',
  type: 'video',
  visibility: 'published',
  week: 3,
  metadata: { video: { url: 'https://youtu.be/abc12345678', duration_seconds: 400 } },
  completion_rules: { video_watched: 0.75 },
};

/** A progress row that records what the service tried to write. */
function progressRow(status: string, analytics: any = {}) {
  const row: any = {
    status,
    analytics,
    started_at: null,
    updates: [] as any[],
    update(patch: any) { row.updates.push(patch); Object.assign(row, patch); return Promise.resolve(row); },
  };
  return row;
}

beforeEach(() => {
  jest.clearAllMocks();
  mockFindCard.mockResolvedValue(CARD);
  mockTypeDef.mockResolvedValue(null);
  mockAssert.mockResolvedValue(undefined);
});

describe('a watched video marks the card started', () => {
  it('promotes an untouched card from available to in_progress', async () => {
    const row = progressRow('available');
    mockFindOrCreate.mockResolvedValue([row]);

    await recordWatchBeat('enr-1', 'card-1', { delta_s: 40, position_s: 40, duration_s: 400 });

    expect(row.updates).toHaveLength(1);
    expect(row.updates[0].status).toBe('in_progress');
    expect(row.updates[0].analytics.watch.watched_s).toBeGreaterThan(0);
  });

  it('sets started_at on that first beat', async () => {
    const row = progressRow('available');
    mockFindOrCreate.mockResolvedValue([row]);

    await recordWatchBeat('enr-1', 'card-1', { delta_s: 40, position_s: 40, duration_s: 400 });

    expect(row.updates[0].started_at).toBeInstanceOf(Date);
  });

  it('does not mark a card started on a zero-progress keepalive from a paused player', async () => {
    const row = progressRow('available');
    mockFindOrCreate.mockResolvedValue([row]);

    await recordWatchBeat('enr-1', 'card-1', { delta_s: 0, position_s: 0, duration_s: 400 });

    expect(row.updates[0].status).toBeUndefined();
    expect(row.status).toBe('available');
  });

  it('never walks a completed card backwards (idempotency / boundary)', async () => {
    const row = progressRow('completed', { watch: { watched_s: 400, max_position_s: 400, duration_s: 400, watched_pct: 100, provider: null } });
    mockFindOrCreate.mockResolvedValue([row]);

    await recordWatchBeat('enr-1', 'card-1', { delta_s: 30, position_s: 400, duration_s: 400 });

    expect(row.updates[0].status).toBeUndefined();
    expect(row.status).toBe('completed');
  });

  it('writes the status once, not on every later beat', async () => {
    const row = progressRow('available');
    mockFindOrCreate.mockResolvedValue([row]);

    await recordWatchBeat('enr-1', 'card-1', { delta_s: 40, position_s: 40, duration_s: 400 });
    await recordWatchBeat('enr-1', 'card-1', { delta_s: 40, position_s: 80, duration_s: 400 });

    expect(row.updates[0].status).toBe('in_progress');
    expect(row.updates[1].status).toBeUndefined();
    expect(row.status).toBe('in_progress');
  });
});

describe('the status write cannot be used to unlock a card', () => {
  it('asserts the lock before it writes anything', async () => {
    const row = progressRow('available');
    mockFindOrCreate.mockResolvedValue([row]);

    await recordWatchBeat('enr-1', 'card-1', { delta_s: 40, position_s: 40, duration_s: 400 });

    expect(mockAssert).toHaveBeenCalledWith('enr-1', CARD);
  });

  it('records nothing at all for a locked card', async () => {
    const row = progressRow('available');
    mockFindOrCreate.mockResolvedValue([row]);
    mockAssert.mockRejectedValue(Object.assign(new Error('Locked'), { status: 423, code: 'card_locked' }));

    await expect(
      recordWatchBeat('enr-1', 'card-1', { delta_s: 40, position_s: 40, duration_s: 400 }),
    ).rejects.toMatchObject({ status: 423, code: 'card_locked' });

    // The decisive assertion: no row was touched, so no 'in_progress' was
    // written, so the feed and assertCardUnlocked still see a locked card.
    expect(mockFindOrCreate).not.toHaveBeenCalled();
    expect(row.updates).toHaveLength(0);
  });

  it('checks the lock before the progress row is even created', async () => {
    const order: string[] = [];
    mockAssert.mockImplementation(async () => { order.push('assert'); });
    mockFindOrCreate.mockImplementation(async () => { order.push('findOrCreate'); return [progressRow('available')]; });

    await recordWatchBeat('enr-1', 'card-1', { delta_s: 40, position_s: 40, duration_s: 400 });

    expect(order).toEqual(['assert', 'findOrCreate']);
  });
});
