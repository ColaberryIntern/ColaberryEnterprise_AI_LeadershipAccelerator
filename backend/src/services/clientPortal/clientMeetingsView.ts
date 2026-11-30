/**
 * The client's Meetings screen (EP1.6): upcoming meetings (join, reschedule) and past ones with their recap.
 * Reads only through the wall. A recap is shown ONLY when staff published it (recap_status 'published'); a
 * draft never leaves, even though it lives on the same meeting row the client can see.
 */
import { Op, type Model } from 'sequelize';
import { ClientMeeting } from '../../models';
import { clientRead } from './clientPortalReads';

export interface RecapView { recordingUrl: string | null; summary: string | null; decisions: string[]; actions: Array<{ text: string; owner: string | null; dueOn: string | null }> }
export interface MeetingView { id: string; startsAt: string; endsAt: string; link: string | null; recap: RecapView | null }
export interface ClientMeetingsScreen { upcoming: MeetingView[]; past: MeetingView[] }

const v = (m: Model, k: string) => m.get(k) as never;
const str = (x: unknown): string | null => (typeof x === 'string' && x.trim() ? x : null);

/** Only the published recap's known fields, re-shaped: nothing else stored in the recap JSON can leak. */
export function publishedRecap(m: Model): RecapView | null {
  if (v(m, 'recap_status') !== 'published') return null;
  const r = (v(m, 'recap') || {}) as Record<string, unknown>;
  const actions = Array.isArray(r.actions) ? r.actions : [];
  return {
    recordingUrl: str(r.recordingUrl),
    summary: str(r.summary),
    decisions: (Array.isArray(r.decisions) ? r.decisions : []).filter((d): d is string => typeof d === 'string'),
    actions: actions.filter((a): a is Record<string, unknown> => !!a && typeof a === 'object')
      .map((a) => ({ text: String(a.text ?? ''), owner: str(a.owner), dueOn: str(a.dueOn) })).filter((a) => a.text),
  };
}

const view = (m: Model): MeetingView => ({
  id: v(m, 'id'), startsAt: new Date(v(m, 'starts_at')).toISOString(), endsAt: new Date(v(m, 'ends_at')).toISOString(), link: v(m, 'link'), recap: publishedRecap(m),
});

export async function clientMeetingsScreen(orgId: string, now = new Date()): Promise<ClientMeetingsScreen> {
  const [upcoming, past] = await Promise.all([
    clientRead(ClientMeeting, orgId, { status: 'booked', ends_at: { [Op.gte]: now } }, { order: [['starts_at', 'ASC']] }),
    clientRead(ClientMeeting, orgId, { status: 'booked', ends_at: { [Op.lt]: now } }, { order: [['starts_at', 'DESC']], limit: 20 }),
  ]);
  return { upcoming: upcoming.map(view), past: past.map(view) };
}
