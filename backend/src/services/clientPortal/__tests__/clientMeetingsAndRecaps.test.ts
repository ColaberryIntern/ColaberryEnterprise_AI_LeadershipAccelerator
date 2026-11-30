/**
 * EP1.6 the client's meetings and the staff recap: walled reads; a recap reaches the client only when
 * published, re-shaped to known fields; the AI draft is validated, retried at most twice, rejected if it uses a
 * banned client word, and falls back to a blank draft; publishing needs a recap; one company only.
 */
const mockClientRead = jest.fn();
const mockStaffRead = jest.fn();
const mockFindOne = jest.fn();
const mockChat = jest.fn();
jest.mock('../../../models', () => ({ ClientMeeting: { findOne: (...a: unknown[]) => mockFindOne(...a) } }));
jest.mock('../clientPortalReads', () => ({ clientRead: (...a: unknown[]) => mockClientRead(...a), staffRead: (...a: unknown[]) => mockStaffRead(...a) }));
jest.mock('../../runtime/runtimeAi', () => ({ chatJson: (...a: unknown[]) => mockChat(...a) }));

/* eslint-disable import/first */
import { Op } from 'sequelize';
import { clientMeetingsScreen, publishedRecap } from '../clientMeetingsView';
import { recapSchema, saveRecap, publishRecap, draftRecap, MeetingNotFound, RecapMissing, AI_ATTEMPTS, AI_TIMEOUT_MS } from '../staffMeetings';
/* eslint-enable import/first */

const ORG = 'org-a';
const NOW = new Date('2026-12-02T15:00:00Z');
const model = (v: Record<string, unknown>) => ({ get: (k: string) => v[k], update: jest.fn(async (c: Record<string, unknown>) => Object.assign(v, c)) });
const RECAP = { summary: 'Agreed the rounding rule.', decisions: ['Round to the nearest dollar'], actions: [{ text: 'Send pay apps', owner: 'Dana', dueOn: '2026-12-04' }], recordingUrl: 'https://rec.example/1' };
const meeting = (over: Record<string, unknown> = {}) => model({ id: 'm1', starts_at: '2026-12-01T16:00:00Z', ends_at: '2026-12-01T16:30:00Z', link: null, status: 'booked', recap: RECAP, recap_status: 'published', ...over });

beforeEach(() => { jest.clearAllMocks(); jest.spyOn(console, 'error').mockImplementation(() => undefined); });

describe('EP1.6 client meetings screen', () => {
  it('walled reads for the company: upcoming (not ended) and past (ended), booked only', async () => {
    mockClientRead.mockResolvedValue([]);
    await clientMeetingsScreen(ORG, NOW);
    const [up, past] = mockClientRead.mock.calls;
    expect(up[1]).toBe(ORG);
    expect(up[2]).toEqual({ status: 'booked', ends_at: { [Op.gte]: NOW } });
    expect(past[2]).toEqual({ status: 'booked', ends_at: { [Op.lt]: NOW } });
  });

  it('a draft (or no) recap never reaches the client; a published one is re-shaped to known fields only', () => {
    expect(publishedRecap(meeting({ recap_status: 'draft' }) as never)).toBeNull();
    expect(publishedRecap(meeting({ recap_status: 'none', recap: null }) as never)).toBeNull();
    const shaped = publishedRecap(meeting({ recap: { ...RECAP, internalNotes: 'margin 40%', actions: [...RECAP.actions, { owner: 'x' }, 'junk'] } }) as never);
    expect(shaped).toEqual({ recordingUrl: 'https://rec.example/1', summary: 'Agreed the rounding rule.', decisions: ['Round to the nearest dollar'], actions: [{ text: 'Send pay apps', owner: 'Dana', dueOn: '2026-12-04' }] });
    expect(JSON.stringify(shaped)).not.toContain('margin');
  });
});

describe('EP1.6 staff recap', () => {
  it('recap input rules', () => {
    expect(recapSchema.safeParse(RECAP).success).toBe(true);
    for (const bad of [{ recordingUrl: 'not a url' }, { recordingUrl: 'javascript:alert(1)' }, { recordingUrl: 'ftp://x.test/a' }, { decisions: [''] }, { actions: [{ text: 'x', dueOn: '2026-02-30' }] }, { summary: 'x', orgId: 'evil' }]) {
      expect(recapSchema.safeParse(bad).success).toBe(false);
    }
  });

  it('saving is a draft (an edit is reviewed again); publish needs a recap; another company\'s meeting is 404', async () => {
    const m = meeting();
    mockFindOne.mockResolvedValueOnce(m);
    await saveRecap(ORG, 'm1', RECAP);
    expect(mockFindOne.mock.calls[0][0].where).toEqual({ id: 'm1', org_id: ORG });
    expect(m.update.mock.calls[0][0]).toMatchObject({ recap: RECAP, recap_status: 'draft' });
    mockFindOne.mockResolvedValueOnce(meeting({ recap: null, recap_status: 'none' }));
    await expect(publishRecap(ORG, 'm1', true)).rejects.toBeInstanceOf(RecapMissing);
    const p = meeting({ recap_status: 'draft' });
    mockFindOne.mockResolvedValueOnce(p);
    await publishRecap(ORG, 'm1', true);
    expect(p.update.mock.calls[0][0]).toMatchObject({ recap_status: 'published' });
    mockFindOne.mockResolvedValueOnce(null);
    await expect(saveRecap(ORG, 'm-foreign', RECAP)).rejects.toBeInstanceOf(MeetingNotFound);
  });

  it('AI draft: a valid answer is returned (not saved)', async () => {
    mockFindOne.mockResolvedValue(meeting());
    mockChat.mockResolvedValueOnce({ parsed: RECAP });
    expect(await draftRecap(ORG, 'm1', 'notes')).toEqual({ recap: RECAP, aiFailed: false });
    expect(mockChat.mock.calls[0][2]).toContain('notes');
  });

  it('AI draft: malformed then banned word -> blank draft, aiFailed, exactly AI_ATTEMPTS calls', async () => {
    mockFindOne.mockResolvedValue(meeting());
    mockChat.mockResolvedValueOnce({ parsed: { summary: 42 } }).mockResolvedValueOnce({ parsed: { ...RECAP, summary: 'Your free pilot is on track.' } });
    const r = await draftRecap(ORG, 'm1', 'notes');
    expect(r).toEqual({ recap: { recordingUrl: null, summary: null, decisions: [], actions: [] }, aiFailed: true });
    expect(mockChat).toHaveBeenCalledTimes(AI_ATTEMPTS);
  });

  it('AI draft: a hung call times out and falls back', async () => {
    jest.useFakeTimers();
    mockFindOne.mockResolvedValue(meeting());
    mockChat.mockImplementation(() => new Promise(() => undefined));
    const pending = draftRecap(ORG, 'm1', 'notes');
    for (let i = 0; i < AI_ATTEMPTS; i += 1) { await Promise.resolve(); await Promise.resolve(); await jest.advanceTimersByTimeAsync(AI_TIMEOUT_MS + 1); }
    await expect(pending).resolves.toMatchObject({ aiFailed: true });
    jest.useRealTimers();
  });

  it('staff list is company-scoped and includes drafts', async () => {
    mockStaffRead.mockResolvedValue([meeting({ recap_status: 'draft' })]);
    const { listMeetings } = await import('../staffMeetings');
    const list = await listMeetings(ORG);
    expect(mockStaffRead.mock.calls[0][1]).toBe(ORG);
    expect(list[0].recapStatus).toBe('draft');
  });
});
