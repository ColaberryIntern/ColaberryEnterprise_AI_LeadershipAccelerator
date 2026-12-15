/**
 * bookingCards.ts: the safe list projection of a room booking, and which bookings a viewer may see
 * in a list. Moved out of communityRoomsController, which had outgrown the file size limit.
 */
import { Op, type WhereOptions } from 'sequelize';
import CommunityRoom from '../../models/CommunityRoom';
import RoomBooking from '../../models/RoomBooking';
import { RoomAccessContext } from './roomEntitlementService';

const CAT_EMOJI: Record<string, string> = {
  start_here: '👋', your_cohort: '🎓', build_together: '🛠️', career_cert: '💼',
  demos_events: '🎤', social: '🎉', live_now: '🔴', private_rooms: '🔒',
};

// Safe list projection for a booking — NEVER includes meeting_link (that is only
// returned by the authorized join endpoint).
export function bookingCard(b: RoomBooking) {
  return {
    id: b.id, room_id: b.room_id, title: b.title, variant: b.variant, state: b.state,
    start_at: b.start_at, end_at: b.end_at, timezone: b.timezone, privacy: b.privacy,
    capacity: b.capacity, outcome: b.outcome, host_enrollment_id: b.host_enrollment_id,
  };
}

// A DB filter that returns bookings the viewer might see: public/cohort, plus any
// room they're a member of (private/invite sessions they have access to).
export function memberFilter(memberRoomIds: Set<string>): WhereOptions {
  return memberRoomIds.size
    ? { [Op.or]: [{ privacy: { [Op.in]: ['public', 'cohort'] } }, { room_id: { [Op.in]: Array.from(memberRoomIds) } }] }
    : { privacy: { [Op.in]: ['public', 'cohort'] } };
}

// Narrows to genuinely-visible bookings (cohort match / membership checked here)
// and tags each with its room's emoji so "Up next" can show the room's icon.
export async function visibleBookingCards(rows: RoomBooking[], ctx: RoomAccessContext, memberRoomIds: Set<string>) {
  const ids = Array.from(new Set(rows.map((b) => b.room_id)));
  const roomList = ids.length ? await CommunityRoom.findAll({ where: { id: { [Op.in]: ids } } }) : [];
  const roomMap = new Map(roomList.map((r) => [r.id, r]));
  const out: Array<ReturnType<typeof bookingCard> & { emoji: string }> = [];
  for (const b of rows) {
    const room = roomMap.get(b.room_id);
    let visible = false;
    if (b.privacy === 'public') visible = !ctx.privateCohort || (!!room?.linked_cohort_id && room.linked_cohort_id === ctx.cohortId) || memberRoomIds.has(b.room_id);
    else if (b.privacy === 'cohort') visible = !!room?.linked_cohort_id && room.linked_cohort_id === ctx.cohortId;
    else visible = memberRoomIds.has(b.room_id);
    if (!visible) continue;
    const emoji = (room?.metadata as { emoji?: string } | undefined)?.emoji || CAT_EMOJI[room?.category || ''] || '📅';
    out.push({ ...bookingCard(b), emoji });
  }
  return out;
}
