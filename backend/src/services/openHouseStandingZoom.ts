import { getSetting } from './settingsService';

/**
 * The one Zoom meeting every Open House runs on.
 *
 * WHY (Ali, 2026-12-17): "they should always be on the same link - i don't know why we are
 * changing the link". Until this, the hourly OpenHouseSessionSync minted a brand-new Zoom
 * meeting for each new Open House session (OH1v), so the Dec 17 session got 87885287034 while
 * Ali was announcing 97320683688. It had to be corrected by hand an hour before class.
 *
 * WHERE IT LIVES. system_settings key `open_house_standing_zoom`, value
 * `{ "meeting_id": "97320683688", "join_url": "https://zoom.us/j/97320683688" }`. A setting, not
 * code, so changing the room is a data change rather than a deploy.
 *
 * FAILURE MODES. A missing key, an unreadable value, or a read error all return null, logged with
 * a stable error_class; the caller then falls back to minting a meeting as before, so an Open
 * House is never left without a link. Attendance still works on a recurring meeting:
 * openHouseZoomAttendance picks the meeting instance closest to the session's start.
 */
export const STANDING_ZOOM_KEY = 'open_house_standing_zoom';

export interface StandingZoom { meetingId: string; joinUrl: string }

/** Pure: the standing meeting out of the stored value, or null when it is not a valid one. */
export function parseStandingZoom(raw: unknown): StandingZoom | null {
  let value = raw;
  if (typeof value === 'string') {
    try { value = JSON.parse(value); } catch { return null; }
  }
  if (!value || typeof value !== 'object') return null;
  const { meeting_id: id, join_url: url } = value as Record<string, unknown>;
  const meetingId = typeof id === 'number' ? String(id) : id;
  if (typeof meetingId !== 'string' || !/^\d{9,12}$/.test(meetingId)) return null;
  if (typeof url !== 'string') return null;
  let parsed: URL;
  try { parsed = new URL(url); } catch { return null; }
  // The link must be a Zoom join link FOR this meeting, so the two can never disagree.
  if (parsed.protocol !== 'https:' || !/(^|\.)zoom\.us$/.test(parsed.hostname)) return null;
  if (parsed.pathname.replace(/\/+$/, '') !== `/j/${meetingId}`) return null;
  return { meetingId, joinUrl: url };
}

function warn(errorClass: string, detail: string): void {
  process.stdout.write(`${JSON.stringify({
    timestamp: new Date().toISOString(), level: 'warn', service: 'open-house-session',
    event: 'standing_zoom_unavailable', outcome: 'failure', error_class: errorClass, context: { detail },
  })}\n`);
}

/** The configured standing meeting, or null (not set, invalid, or unreadable). Never throws. */
export async function getStandingZoom(read: (key: string) => Promise<unknown> = getSetting): Promise<StandingZoom | null> {
  let raw: unknown;
  try { raw = await read(STANDING_ZOOM_KEY); } catch (e) {
    warn('UpstreamUnavailable', (e as Error).message);
    return null;
  }
  if (raw === null || raw === undefined) return null;
  const zoom = parseStandingZoom(raw);
  if (!zoom) warn('ValidationError', `${STANDING_ZOOM_KEY} is not { meeting_id, join_url } for one Zoom meeting`);
  return zoom;
}
