/**
 * Zoom attendance for an Open House (Dec 4): Zoom joiners count as attended, people already on
 * the missed track are moved to the attended one, and every step is safe to re-run.
 */
const query = jest.fn();
const book = jest.fn();
const findCampaign = jest.fn();
jest.mock('../../config/database', () => ({ sequelize: { query: (...a: unknown[]) => query(...a) } }));
jest.mock('../../models', () => ({ ScheduledEmail: {}, CampaignLead: {} }));
jest.mock('../zoom/zoomApiClient', () => ({ zoomApiRequest: jest.fn() }));
jest.mock('../openHouseFollowup', () => ({
  ...jest.requireActual('../openHouseFollowup'),
  bookOpenHouseFollowups: (...a: unknown[]) => book(...a),
  findFollowupCampaign: (...a: unknown[]) => findCampaign(...a),
}));

import {
  meetingIdFromLink, normalizeName, matchParticipants, fetchSessionParticipants, importZoomAttendance, importRecentZoomAttendance,
  ZoomScopeMissing, MIN_ZOOM_MINUTES, TO_PROMOTE_SQL, RECLASSIFY_MISSED_SQL,
} from '../openHouseZoomAttendance';
import { INSERT_ZOOM_ATTENDANCE_SQL, __resetZoomAttendanceTableForTests } from '../openHouseZoomAttendanceStore';
import { FOLLOWUP_PEOPLE_SQL } from '../openHouseFollowup';

const START = new Date('2026-12-04T00:30:00Z'); // Dec 3, 6:30 PM CST
const END = new Date('2026-12-04T01:30:00Z');
const W = { start: START, end: END };
const at = (min: number) => new Date(START.getTime() + min * 60_000).toISOString();
const REGS = [{ email: 'ana@x.io', name: 'Ana Lopez' }, { email: 'ben@x.io', name: 'Ben Okafor' }, { email: 'cy@x.io', name: 'Cy' },
  { email: 'dee1@x.io', name: 'Dee Smith' }, { email: 'dee2@x.io', name: 'Dee Smith' }];
const quiet = () => undefined;
const SCOPE_ERR = new Error('Zoom API error 400: {"code":4711,"message":"Invalid access token, does not contain scopes:[x]"}');

beforeEach(() => { jest.clearAllMocks(); __resetZoomAttendanceTableForTests(); });

describe('meetingIdFromLink / normalizeName', () => {
  it('reads the meeting id from the usual join links, and nothing from others', () => {
    expect(meetingIdFromLink('https://colaberry.zoom.us/j/97320683688?pwd=abc')).toBe('97320683688');
    expect(meetingIdFromLink('https://us06web.zoom.us/w/88047961512')).toBe('88047961512');
    expect(meetingIdFromLink('https://meet.google.com/abc-defg-hij')).toBeNull();
    expect(meetingIdFromLink(null)).toBeNull();
    expect(meetingIdFromLink('')).toBeNull();
  });
  it('normalizes names for exact comparison', () => {
    expect(normalizeName('  Ana   LOPEZ ')).toBe('ana lopez');
    expect(normalizeName('Ben-Okafor (iPhone)')).toBe('ben okafor iphone');
    expect(normalizeName(undefined)).toBe('');
  });
});

describe('matchParticipants', () => {
  it('matches by Zoom email first, then by a unique full name among registrants', () => {
    const m = matchParticipants([
      { name: 'whatever', user_email: 'Walkin@Y.io', join_time: at(2), duration: 1800 },
      { name: 'Ana Lopez', user_email: '', join_time: at(5), duration: 3000 },
    ], REGS, W);
    expect(m.matches).toEqual([
      { email: 'walkin@y.io', matched_by: 'email', minutes: 30, first_join_at: at(2) },
      { email: 'ana@x.io', matched_by: 'name', minutes: 50, first_join_at: at(5) },
    ]);
  });

  it('sums rejoins of the same person and keeps the first join', () => {
    const m = matchParticipants([
      { name: 'Ben Okafor', join_time: at(30), duration: 300 },
      { name: 'Ben Okafor', join_time: at(1), duration: 400 },
    ], REGS, W);
    expect(m.matches).toEqual([{ email: 'ben@x.io', matched_by: 'name', minutes: 12, first_join_at: at(1) }]);
  });

  it('never matches an ambiguous or single-word name, staff, a short visit, or another meeting', () => {
    const m = matchParticipants([
      { name: 'Dee Smith', join_time: at(1), duration: 3600 },      // two registrants share it
      { name: 'Cy', join_time: at(1), duration: 3600 },             // one word
      { name: 'Host', user_email: 'jackie@colaberry.com', join_time: at(-10), duration: 4000 },
      { name: 'Ana Lopez', join_time: at(1), duration: (MIN_ZOOM_MINUTES - 1) * 60 },
      { name: 'Ben Okafor', join_time: at(60 * 24), duration: 3600 }, // a different day's meeting
      { name: '', join_time: at(1), duration: 3600 },
    ], REGS, W);
    expect(m.matches).toEqual([]);
    expect(m).toMatchObject({ unmatched: 2, staff: 1, below_minimum: 1, outside_window: 1 });
  });

  it('is empty for no participants (boundary)', () => {
    expect(matchParticipants([], REGS, W)).toEqual({ matches: [], staff: 0, below_minimum: 0, unmatched: 0, outside_window: 0 });
  });
});

describe('fetchSessionParticipants', () => {
  it('uses the instance that ran at the session time, and follows pages', async () => {
    const get = jest.fn(async (p: string) => {
      if (p.endsWith('/instances')) return { meetings: [{ uuid: 'old==', start_time: '2026-11-30T00:30:00Z' }, { uuid: 'a/b==', start_time: '2026-12-04T00:28:00Z' }] };
      if (p.includes('next_page_token=t2')) return { participants: [{ name: 'B' }] };
      return { participants: [{ name: 'A' }], next_page_token: 't2' };
    });
    const r = await fetchSessionParticipants('973', START, get as any);
    expect(r.via).toBe('instance');
    expect(r.participants).toHaveLength(2);
    expect(get.mock.calls[1][0]).toContain(`/past_meetings/${encodeURIComponent('a/b==')}/participants`);
  });

  it('falls back to the latest instance when the app may not list instances', async () => {
    const get = jest.fn(async (p: string) => { if (p.endsWith('/instances')) throw SCOPE_ERR; return { participants: [{ name: 'A' }] }; });
    const r = await fetchSessionParticipants('973', START, get as any);
    expect(r).toEqual({ via: 'latest', participants: [{ name: 'A' }] });
  });

  it('says the participant scope is missing, distinctly from a Zoom error', async () => {
    await expect(fetchSessionParticipants('973', START, jest.fn(async () => { throw SCOPE_ERR; }) as any)).rejects.toBeInstanceOf(ZoomScopeMissing);
    const boom = new Error('Zoom API error 500');
    await expect(fetchSessionParticipants('973', START, jest.fn(async (p: string) => { if (p.endsWith('/instances')) throw SCOPE_ERR; throw boom; }) as any)).rejects.toBe(boom);
  });
});

const SESSION = { id: 'adb9de2c-a21c-4761-b0fc-4b31fedeab66', session_date: '2026-12-03', start_time: '18:30', end_time: '19:30', status: 'completed', open_house_event_id: 'ev-3', meeting_link: 'https://colaberry.zoom.us/j/97320683688?pwd=x' };
const AFTER = new Date('2026-12-04T16:00:00Z');

function db(promote: Array<{ lead_id: number }> = [{ lead_id: 41 }]) {
  query.mockImplementation(async (sql: string) => {
    if (/FROM live_sessions WHERE id = :sid/.test(sql)) return [SESSION];
    if (/FROM open_house_registrations r/.test(sql)) return REGS;
    if (sql === TO_PROMOTE_SQL) return promote;
    return [];
  });
}
// any: a jest Mock is not assignable to the importer's zoomGet signature; the shape is checked by the tests themselves.
const zoom = (participants: any[]): any => jest.fn(async (p: string) => (p.endsWith('/instances') ? { meetings: [{ uuid: 'u1', start_time: '2026-12-04T00:30:00Z' }] } : { participants }));

describe('importZoomAttendance', () => {
  it('stores matches and moves people booked as missed to the attended track', async () => {
    db();
    findCampaign.mockResolvedValue({ id: 'camp-f', status: 'active' });
    book.mockResolvedValue({ booked: 1 });
    const r = await importZoomAttendance(SESSION.id, { now: AFTER, log: quiet, zoomGet: zoom([{ name: 'Ana Lopez', join_time: at(1), duration: 3000 }]) });
    expect(r).toMatchObject({ outcome: 'imported', via: 'instance', participants: 1, matched_name: 1, stored: 1, promoted: 1, promote_errors: 0 });
    const sqls = query.mock.calls.map((c) => c[0]);
    expect(sqls).toContain(INSERT_ZOOM_ATTENDANCE_SQL);
    expect(sqls).toContain(RECLASSIFY_MISSED_SQL);
    expect(book).toHaveBeenCalledWith(SESSION.id, expect.objectContaining({ leadId: 41 }));
  });

  it('a dry run reads Zoom and writes nothing', async () => {
    db();
    const r = await importZoomAttendance(SESSION.id, { now: AFTER, dryRun: true, log: quiet, zoomGet: zoom([{ name: 'Ana Lopez', join_time: at(1), duration: 3000 }]) });
    expect(r).toMatchObject({ outcome: 'dry_run', matched_name: 1, stored: 0 });
    expect(query.mock.calls.map((c) => c[0])).not.toContain(INSERT_ZOOM_ATTENDANCE_SQL);
    expect(book).not.toHaveBeenCalled();
  });

  it('missing scope: nothing written, outcome says so', async () => {
    db();
    const r = await importZoomAttendance(SESSION.id, { now: AFTER, log: quiet, zoomGet: jest.fn(async () => { throw SCOPE_ERR; }) as any });
    expect(r.outcome).toBe('scope_missing');
    expect(query.mock.calls.map((c) => c[0])).not.toContain(INSERT_ZOOM_ATTENDANCE_SQL);
  });

  it('the latest instance is another day: instance_not_found, nothing written', async () => {
    db();
    const get = jest.fn(async (p: string) => { if (p.endsWith('/instances')) throw SCOPE_ERR; return { participants: [{ name: 'Ana Lopez', join_time: '2026-12-08T00:35:00Z', duration: 3000 }] }; });
    const r = await importZoomAttendance(SESSION.id, { now: AFTER, log: quiet, zoomGet: get as any });
    expect(r.outcome).toBe('instance_not_found');
    expect(query.mock.calls.map((c) => c[0])).not.toContain(INSERT_ZOOM_ATTENDANCE_SQL);
  });

  it('waits until the session has ended, and needs a Zoom link', async () => {
    db();
    expect((await importZoomAttendance(SESSION.id, { now: new Date('2026-12-04T01:00:00Z'), log: quiet, zoomGet: zoom([]) })).outcome).toBe('not_ended');
    query.mockImplementation(async (sql: string) => (/FROM live_sessions WHERE id/.test(sql) ? [{ ...SESSION, meeting_link: null }] : []));
    expect((await importZoomAttendance(SESSION.id, { now: AFTER, log: quiet, zoomGet: zoom([]) })).outcome).toBe('no_meeting_link');
  });

  it('one promotion failing does not stop the next', async () => {
    db([{ lead_id: 1 }, { lead_id: 2 }]);
    findCampaign.mockResolvedValue({ id: 'camp-f', status: 'active' });
    book.mockRejectedValueOnce(new Error('deadlock')).mockResolvedValueOnce({ booked: 1 });
    const r = await importZoomAttendance(SESSION.id, { now: AFTER, log: quiet, zoomGet: zoom([{ name: 'Ana Lopez', join_time: at(1), duration: 3000 }]) });
    expect(r).toMatchObject({ promoted: 1, promote_errors: 1 });
  });
});

describe('idempotency is in the SQL', () => {
  it('inserts never duplicate, promotion skips anyone already attended or reclassified', () => {
    expect(INSERT_ZOOM_ATTENDANCE_SQL).toMatch(/ON CONFLICT \(session_id, email_lower\) DO NOTHING/);
    expect(TO_PROMOTE_SQL).toMatch(/followup_track' = 'attended'/);
    expect(TO_PROMOTE_SQL).toMatch(/reclassified', ''\) <> 'true'/);
    expect(RECLASSIFY_MISSED_SQL).toMatch(/reclassified', ''\) <> 'true'/);
    expect(RECLASSIFY_MISSED_SQL).toMatch(/WHEN status = 'pending' THEN 'cancelled' ELSE status END/);
  });
  it('the follow-up counts Zoom attendance and ignores reclassified rows when checking for a booking', () => {
    expect(FOLLOWUP_PEOPLE_SQL).toMatch(/FROM open_house_zoom_attendance z WHERE z\.session_id = CAST\(:sid AS uuid\)/);
    expect(FOLLOWUP_PEOPLE_SQL).toMatch(/reclassified', ''\) <> 'true'/);
  });
});

describe('importRecentZoomAttendance', () => {
  it('never throws, and one bad session does not stop the rest', async () => {
    let n = 0;
    query.mockImplementation(async (sql: string) => {
      if (/session_date BETWEEN CURRENT_DATE/.test(sql)) return [{ id: 's1' }, { id: 's2' }];
      if (/FROM live_sessions WHERE id = :sid/.test(sql)) { n += 1; if (n === 1) throw new Error('db down'); return []; }
      return [];
    });
    const out = await importRecentZoomAttendance({ log: quiet });
    expect(out).toEqual([expect.objectContaining({ outcome: 'no_session' })]);
  });
});
