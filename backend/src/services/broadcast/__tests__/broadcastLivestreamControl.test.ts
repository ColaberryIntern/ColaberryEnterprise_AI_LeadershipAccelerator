/**
 * broadcastLivestreamControl — resolving one occurrence's feed, and refusing honestly.
 *
 * The cases that matter most here are the refusals, because every one of them was a real
 * failure mode of the two airings this replaces:
 *
 *   no_zoom_meeting   the class has a player, an audience and a recording destination, and no
 *                     video will ever arrive. It must be an error in the log, not a shrug.
 *   no_live_input     the occurrence L7.1 created had no provider_session_id and was unplayable.
 *   MeetingNotStarted on stop, the normal answer once the Zoom meeting has closed. Reported as
 *                     success, or every clean end looks like a fault and the real ones get lost.
 *
 * The database is mocked, so this runs in CI without one.
 */
jest.mock('../../../config/database', () => ({
  sequelize: { query: jest.fn() },
}));
jest.mock('../../../config/env', () => ({
  env: { frontendUrl: 'https://enterprise.colaberry.ai' },
}));
jest.mock('../../email/sessionReminderEmail', () => ({
  sessionCheckinUrl: (id: string, base: string) => `${base}/checkin/${id}`,
}));

import { sequelize } from '../../../config/database';
import {
  startLivestreamForOccurrence,
  stopLivestreamForOccurrence,
  zoomPushEnabled,
} from '../broadcastLivestreamControl';
import { ZoomLivestreamError } from '../../zoom/zoomLivestream';

const query = (sequelize as unknown as { query: jest.Mock }).query;

const OCC = '04aa1ecb-ca79-42d1-bcc9-8ad46a52dbba';
const INPUT_UID = 'ed843de347601f51d2ae57374a645b8a';
const SESSION = '824f12eb-2a63-4b67-a872-f3d175b550e2';
const MEETING = '88047961512';
const KEY = 'cf-stream-key-7f3a9b2e4d';

const target = (over: Record<string, unknown> = {}) => [{
  occurrence_id: OCC,
  provider_session_id: INPUT_UID,
  session_id: SESSION,
  zoom_meeting_id: MEETING,
  ...over,
}];

const liveInput = {
  uid: INPUT_UID,
  rtmpsUrl: 'rtmps://live.cloudflare.com:443/live/',
  rtmpsStreamKey: KEY,
  requireSignedURLs: true,
  status: 'connected',
};

let logged: string[] = [];

const seams = () => ({
  readLiveInputImpl: jest.fn(async () => liveInput) as never,
  configureImpl: jest.fn(async () => {}) as never,
  setStatusImpl: jest.fn(async () => {}) as never,
});

beforeEach(() => {
  jest.clearAllMocks();
  logged = [];
  for (const level of ['log', 'warn', 'error'] as const) {
    jest.spyOn(console, level).mockImplementation((...args: unknown[]) => { logged.push(String(args[0])); });
  }
});

afterEach(() => jest.restoreAllMocks());

describe('zoomPushEnabled', () => {
  it('is on by default, because a feature that is off is not the product', () => {
    expect(zoomPushEnabled({})).toBe(true);
    expect(zoomPushEnabled({ BROADCAST_ZOOM_PUSH: '' })).toBe(true);
    expect(zoomPushEnabled({ BROADCAST_ZOOM_PUSH: 'on' })).toBe(true);
  });

  it('honours the off switch in each spelling an operator is likely to reach for', () => {
    for (const v of ['off', 'OFF', 'false', '0', ' off ']) {
      expect(zoomPushEnabled({ BROADCAST_ZOOM_PUSH: v })).toBe(false);
    }
  });
});

describe('startLivestreamForOccurrence', () => {
  it('reads Cloudflare, configures Zoom, then starts the push, in that order', async () => {
    query.mockResolvedValue(target());
    const s = seams();

    const r = await startLivestreamForOccurrence(OCC, { ...s, correlationId: 'trace-1' });

    expect(r).toMatchObject({ ok: true, started: true, meetingId: MEETING });
    expect(s.readLiveInputImpl).toHaveBeenCalledWith(INPUT_UID, { correlationId: 'trace-1' });
    expect(s.configureImpl).toHaveBeenCalledWith(
      MEETING,
      {
        streamUrl: liveInput.rtmpsUrl,
        streamKey: KEY,
        pageUrl: `https://enterprise.colaberry.ai/portal/live/${SESSION}`,
      },
      { correlationId: 'trace-1' },
    );
    expect(s.setStatusImpl).toHaveBeenCalledWith(MEETING, 'start', { correlationId: 'trace-1' });

    // Cloudflare before Zoom: a Cloudflare failure must not leave Zoom half-configured.
    const readOrder = (s.readLiveInputImpl as unknown as jest.Mock).mock.invocationCallOrder[0];
    const configOrder = (s.configureImpl as unknown as jest.Mock).mock.invocationCallOrder[0];
    const startOrder = (s.setStatusImpl as unknown as jest.Mock).mock.invocationCallOrder[0];
    expect(readOrder).toBeLessThan(configOrder);
    expect(configOrder).toBeLessThan(startOrder);
  });

  it('never logs the stream key', async () => {
    query.mockResolvedValue(target());
    await startLivestreamForOccurrence(OCC, seams());
    expect(logged.join('\n')).not.toContain(KEY);
  });

  it('does nothing at all when the push is switched off', async () => {
    const s = seams();
    const r = await startLivestreamForOccurrence(OCC, { ...s, env: { BROADCAST_ZOOM_PUSH: 'off' } });
    expect(r).toEqual({ ok: false, reason: 'disabled' });
    expect(query).not.toHaveBeenCalled();
    expect(s.setStatusImpl).not.toHaveBeenCalled();
  });

  it('refuses a missing occurrence', async () => {
    query.mockResolvedValue([]);
    const r = await startLivestreamForOccurrence(OCC, seams());
    expect(r).toEqual({ ok: false, reason: 'occurrence_not_found' });
  });

  it('refuses an occurrence with no live input instead of configuring rtmps://undefined', async () => {
    query.mockResolvedValue(target({ provider_session_id: null }));
    const s = seams();
    const r = await startLivestreamForOccurrence(OCC, s);
    expect(r).toEqual({ ok: false, reason: 'no_live_input' });
    expect(s.readLiveInputImpl).not.toHaveBeenCalled();
  });

  it('refuses an occurrence with no session link', async () => {
    query.mockResolvedValue(target({ session_id: null }));
    const r = await startLivestreamForOccurrence(OCC, seams());
    expect(r).toEqual({ ok: false, reason: 'no_session_link' });
  });

  it('logs an ERROR when the session has no Zoom meeting, because no video will ever arrive', async () => {
    query.mockResolvedValue(target({ zoom_meeting_id: null }));
    const s = seams();
    const r = await startLivestreamForOccurrence(OCC, s);
    expect(r).toEqual({ ok: false, reason: 'no_zoom_meeting' });
    expect(s.configureImpl).not.toHaveBeenCalled();
    expect(logged.some((l) => l.includes('"level":"error"') && l.includes('no_zoom_meeting'))).toBe(true);
  });

  it('reports a Cloudflare failure as its own reason and never touches Zoom', async () => {
    query.mockResolvedValue(target());
    const s = seams();
    (s.readLiveInputImpl as unknown as jest.Mock).mockRejectedValue(
      Object.assign(new Error('nope'), { error_class: 'Unauthorized' }),
    );

    const r = await startLivestreamForOccurrence(OCC, s);
    expect(r).toMatchObject({ ok: false, reason: 'cloudflare_unavailable', error_class: 'Unauthorized' });
    expect(s.configureImpl).not.toHaveBeenCalled();
    expect(s.setStatusImpl).not.toHaveBeenCalled();
  });

  it('carries the Zoom error class through, and does not throw', async () => {
    query.mockResolvedValue(target());
    const s = seams();
    (s.setStatusImpl as unknown as jest.Mock).mockRejectedValue(
      new ZoomLivestreamError('MeetingNotFound', 'not found', { status: 404 }),
    );

    const r = await startLivestreamForOccurrence(OCC, s);
    expect(r).toMatchObject({ ok: false, reason: 'zoom_failed', error_class: 'MeetingNotFound', meetingId: MEETING });
  });

  it('is safe to call twice: a second call is a second independent attempt, not a double push', async () => {
    // Idempotency is owned by the caller's version-guarded UPDATE; what this asserts is that a
    // repeat call cannot corrupt state here, because configure is idempotent at Zoom's end.
    query.mockResolvedValue(target());
    const s = seams();
    const a = await startLivestreamForOccurrence(OCC, s);
    const b = await startLivestreamForOccurrence(OCC, s);
    expect(a).toEqual(b);
    expect(s.configureImpl).toHaveBeenCalledTimes(2);
  });
});

describe('stopLivestreamForOccurrence', () => {
  it('stops the push', async () => {
    query.mockResolvedValue(target());
    const s = seams();
    const r = await stopLivestreamForOccurrence(OCC, { ...s, correlationId: 'trace-2' });
    expect(r).toMatchObject({ ok: true, stopped: true, meetingId: MEETING });
    expect(s.setStatusImpl).toHaveBeenCalledWith(MEETING, 'stop', { correlationId: 'trace-2' });
  });

  it('treats "meeting has not started" as nothing-left-to-stop, not as a fault', async () => {
    query.mockResolvedValue(target());
    const s = seams();
    (s.setStatusImpl as unknown as jest.Mock).mockRejectedValue(
      new ZoomLivestreamError('MeetingNotStarted', 'Meeting has not started', { status: 400, zoomCode: 3000 }),
    );

    const r = await stopLivestreamForOccurrence(OCC, s);
    expect(r).toMatchObject({ ok: true, stopped: false, alreadyStopped: true });
    expect(logged.some((l) => l.includes('livestream_stop_noop'))).toBe(true);
    expect(logged.some((l) => l.includes('"level":"error"'))).toBe(false);
  });

  it('reports a genuine Zoom refusal as a failure', async () => {
    query.mockResolvedValue(target());
    const s = seams();
    (s.setStatusImpl as unknown as jest.Mock).mockRejectedValue(
      new ZoomLivestreamError('AuthError', 'bad token', { status: 401 }),
    );

    const r = await stopLivestreamForOccurrence(OCC, s);
    expect(r).toMatchObject({ ok: false, reason: 'zoom_failed', error_class: 'AuthError' });
  });

  it('warns rather than errors when there was never a Zoom meeting to stop', async () => {
    query.mockResolvedValue(target({ zoom_meeting_id: null }));
    const r = await stopLivestreamForOccurrence(OCC, seams());
    expect(r).toEqual({ ok: false, reason: 'no_zoom_meeting' });
    expect(logged.some((l) => l.includes('"level":"warn"'))).toBe(true);
  });

  it('does nothing when the push is switched off', async () => {
    const s = seams();
    const r = await stopLivestreamForOccurrence(OCC, { ...s, env: { BROADCAST_ZOOM_PUSH: 'off' } });
    expect(r).toEqual({ ok: false, reason: 'disabled' });
    expect(query).not.toHaveBeenCalled();
  });
});
