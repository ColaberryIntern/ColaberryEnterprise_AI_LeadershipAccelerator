import { Op } from 'sequelize';
import CommunityRoom, { RoomCategory, RoomPrivacy } from '../../models/CommunityRoom';
import RoomMembership from '../../models/RoomMembership';
import RoomBooking from '../../models/RoomBooking';
import RoomMessage from '../../models/RoomMessage';
import LiveSession from '../../models/LiveSession';
import { emitRoomEvent } from './roomOutboxService';
import { ROOM_EVENTS } from './roomEvents';
import {
  RoomAccessContext,
  roomVisibility,
  toRoomShell,
  RoomShell,
  canModerate,
  canJoinMeeting,
  canUploadResource,
} from './roomEntitlementService';
import { sessionRoomPrivacy } from './cohortRoomService';
import { isPrivateCohortId } from '../privateCohort/privateCohort';
import { getMeetingProvider } from './meetingProvider';
import { reserveRoomHost } from '../zoom/roomHostAllocator';
import { extractZoomMeetingId } from '../zoomService';
import { checkRoomLink } from './roomLinkHealth';
import { log, slugify, shortToken, truncated, notFoundError, forbiddenError, validationError, conflictError } from './roomShared';

// Rooms CRUD + discovery + the official-session linkage. Entitlement decisions
// are delegated to roomEntitlementService; this module never returns a room a
// viewer may not see (private/invite-only collapse to a locked shell).

export async function getMembership(roomId: string, enrollmentId: string): Promise<RoomMembership | null> {
  return RoomMembership.findOne({ where: { room_id: roomId, enrollment_id: enrollmentId } });
}

/** The rooms routes set `privateCohort` already; callers elsewhere (the classroom rail, the campus hallway) do not. */
async function withPrivateCohort(ctx: RoomAccessContext): Promise<RoomAccessContext> {
  return ctx.privateCohort === undefined ? { ...ctx, privateCohort: await isPrivateCohortId(ctx.cohortId) } : ctx;
}

// Idempotent linked cohort room for an official LiveSession (acceptance #1).
// Keyed on linked_live_session_id (partial unique index) so re-running session
// creation never spawns a second room. Best-effort caller: never blocks session
// creation on this.
export async function ensureRoomForSession(session: LiveSession): Promise<CommunityRoom> {
  const [room, created] = await CommunityRoom.findOrCreate({
    where: { linked_live_session_id: session.id },
    defaults: {
      slug: `session-${session.id}`,
      name: truncated(session.title, 200) || `Session ${session.session_number}`,
      category: 'your_cohort',
      room_type: 'scheduled',
      status: 'active',
      topic: truncated(session.description, 255),
      // The batch's orientation is theirs alone; every session after it is the
      // combined monthly class that all batches attend. See
      // cohortRoomService.sessionRoomPrivacy for why this is read off the title
      // rather than session_number.
      // A private cohort's classes are never combined, so all of its rooms are its own.
      privacy: (await isPrivateCohortId(session.cohort_id)) ? 'cohort' : sessionRoomPrivacy(session),
      linked_cohort_id: session.cohort_id,
      linked_live_session_id: session.id,
      is_system: true,
      created_by: 'system',
    },
  });
  if (created) {
    await emitRoomEvent({ eventType: ROOM_EVENTS.RoomCreated, aggregateType: 'room', aggregateId: room.id });
    log('info', 'room_created_for_session', { room_id: room.id, session_id: session.id });
  }
  return room;
}

// Global Library — a well-known, is_system public room whose room_resources
// ARE the platform-wide file library. Reuses the existing public-room
// entitlement path (isEligible short-circuits true for privacy:'public') so
// "visible to everyone" costs no new schema/entitlement branches. Excluded
// from normal browsing (see listRoomsForViewer) — reached only via its own
// page + GET .../library.
export const GLOBAL_LIBRARY_SLUG = 'global-library';

export async function ensureGlobalLibraryRoom(): Promise<CommunityRoom> {
  const [room, created] = await CommunityRoom.findOrCreate({
    where: { slug: GLOBAL_LIBRARY_SLUG },
    defaults: {
      slug: GLOBAL_LIBRARY_SLUG,
      name: 'Global Library',
      category: 'library',
      room_type: 'persistent',
      privacy: 'public',
      status: 'active',
      topic: 'Shared documents for everyone in the program',
      is_system: true,
      created_by: 'system',
    },
  });
  if (created) log('info', 'global_library_room_created', { room_id: room.id });
  return room;
}

export interface CreateRoomInput {
  name: string;
  category?: RoomCategory;
  privacy?: RoomPrivacy;
  description?: string;
  topic?: string;
  capacity?: number;
  linked_project_id?: string;
  linked_module_id?: string;
  is_video?: boolean;
  emoji?: string;
}

export async function createRoom(ctx: RoomAccessContext, input: CreateRoomInput): Promise<CommunityRoom> {
  // Members create PRIVATE or COHORT rooms only — public rooms are system-seeded
  // (the always-open defaults) or admin-created. Default + coerce to private.
  let privacy: RoomPrivacy = input.privacy || 'private';
  if (privacy === 'public' && !ctx.isAdmin) privacy = 'private';
  const room = await CommunityRoom.create({
    slug: slugify(input.name, shortToken()),
    name: input.name,
    category: input.category || 'social',
    room_type: 'persistent',
    privacy,
    status: 'active',
    description: input.description ?? null,
    topic: input.topic ?? null,
    capacity: input.capacity ?? null,
    owner_enrollment_id: ctx.enrollmentId,
    linked_cohort_id: ctx.cohortId ?? null,
    linked_project_id: input.linked_project_id ?? null,
    linked_module_id: input.linked_module_id ?? null,
    // Video rooms are always-open: anyone eligible can jump into the same call
    // anytime. The link is minted lazily on first join (see joinVideoRoom).
    is_video: input.is_video ?? false,
    always_open: input.is_video ?? false,
    is_system: false,
    created_by: ctx.enrollmentId,
    metadata: input.emoji ? { emoji: input.emoji } : {},
  });
  // Creator is the owner member.
  await RoomMembership.findOrCreate({
    where: { room_id: room.id, enrollment_id: ctx.enrollmentId },
    defaults: {
      room_id: room.id,
      enrollment_id: ctx.enrollmentId,
      role: 'owner',
      access_state: 'active',
      joined_at: new Date(),
    },
  });
  await emitRoomEvent({ eventType: ROOM_EVENTS.RoomCreated, aggregateType: 'room', aggregateId: room.id });
  log('info', 'room_created', { room_id: room.id, by: ctx.enrollmentId, privacy: room.privacy });
  return room;
}

export interface RoomView {
  visibility: 'full' | 'shell';
  room: CommunityRoom | RoomShell;
  membership: RoomMembership | null;
  can_upload_resource: boolean;
}

// Returns the viewer-appropriate projection of a room, or throws 404 when the
// room is hidden to this viewer (so a hidden cohort room is indistinguishable
// from a non-existent one).
export async function getRoomForViewer(viewer: RoomAccessContext, roomId: string): Promise<RoomView> {
  const ctx = await withPrivateCohort(viewer);
  const room = await CommunityRoom.findByPk(roomId);
  if (!room) throw notFoundError('Room not found');
  const membership = await getMembership(roomId, ctx.enrollmentId);
  const vis = roomVisibility(room, ctx, membership);
  if (vis === 'hidden') throw notFoundError('Room not found');
  if (vis === 'shell') return { visibility: 'shell', room: toRoomShell(room), membership, can_upload_resource: false };
  return { visibility: 'full', room, membership, can_upload_resource: canUploadResource(room, ctx, membership) };
}

export interface ListRoomsFilter {
  category?: RoomCategory;
}

// Discovery/browse. Every candidate room is passed through the entitlement
// projection; hidden rooms are dropped, private/invite-only rooms collapse to a
// shell. Never leaks a private room's details in a list payload.
export async function listRoomsForViewer(
  viewer: RoomAccessContext,
  filter: ListRoomsFilter = {},
): Promise<Array<{ visibility: 'full' | 'shell'; room: CommunityRoom | RoomShell }>> {
  const ctx = await withPrivateCohort(viewer);
  const where: Record<string, unknown> = {
    status: { [Op.in]: ['active', 'locked'] },
    // The Global Library is reached via its own page + GET .../library, never
    // through normal room browsing/rail.
    slug: { [Op.ne]: GLOBAL_LIBRARY_SLUG },
    // Exclude two room_types that don't belong in the general browse rail:
    // 'dm' (1:1 direct messages — reached via the People panel/chat dock,
    // dmService.ts, never by browsing; every DM ever opened was piling up
    // here forever, all sharing the hardcoded name "Direct message") and
    // 'scheduled' (a real class's own Colaberry Commons room — reached via
    // Today/Classroom/Schedule/the topbar pill, or the organized cohort view
    // at /portal/sessions, not by scrolling a flat room list). Neither
    // exclusion affects direct navigation to a specific room by id — that
    // goes through getRoomForViewer, not this listing.
    room_type: { [Op.notIn]: ['dm', 'scheduled'] },
  };
  if (filter.category) where.category = filter.category;
  const rooms = await CommunityRoom.findAll({ where, order: [['created_at', 'DESC']], limit: 200 });

  const myMemberships = await RoomMembership.findAll({
    where: { enrollment_id: ctx.enrollmentId, room_id: { [Op.in]: rooms.map((r) => r.id) } },
  });
  const membershipByRoom = new Map(myMemberships.map((m) => [m.room_id, m]));

  const out: Array<{ visibility: 'full' | 'shell'; room: CommunityRoom | RoomShell }> = [];
  for (const room of rooms) {
    const vis = roomVisibility(room, ctx, membershipByRoom.get(room.id) || null);
    if (vis === 'hidden') continue;
    out.push(vis === 'shell' ? { visibility: 'shell', room: toRoomShell(room) } : { visibility: 'full', room });
  }
  return out;
}

export interface UpdateRoomInput {
  /** Validated at the route boundary: https URL or site-relative path only. */
  icon_url?: string | null;
  name?: string;
  description?: string | null;
  topic?: string | null;
  category?: RoomCategory;
  privacy?: RoomPrivacy;
  capacity?: number | null;
  status?: 'active' | 'archived' | 'locked';
}

export async function updateRoom(
  ctx: RoomAccessContext,
  roomId: string,
  patch: UpdateRoomInput,
): Promise<CommunityRoom> {
  const room = await CommunityRoom.findByPk(roomId);
  if (!room) throw notFoundError('Room not found');
  const membership = await getMembership(roomId, ctx.enrollmentId);
  if (!canModerate(ctx, membership)) throw forbiddenError('Not authorized to edit this room');
  const prevPrivacy = room.privacy;
  await room.update({
    ...(patch.name !== undefined ? { name: patch.name } : {}),
    ...(patch.description !== undefined ? { description: patch.description } : {}),
    ...(patch.topic !== undefined ? { topic: patch.topic } : {}),
    ...(patch.category !== undefined ? { category: patch.category } : {}),
    ...(patch.privacy !== undefined ? { privacy: patch.privacy } : {}),
    ...(patch.capacity !== undefined ? { capacity: patch.capacity } : {}),
    ...(patch.status !== undefined ? { status: patch.status } : {}),
    ...(patch.icon_url !== undefined ? { icon_url: patch.icon_url } : {}),
  });
  if (patch.privacy !== undefined && patch.privacy !== prevPrivacy) {
    await emitRoomEvent({ eventType: ROOM_EVENTS.RoomAccessChanged, aggregateType: 'room', aggregateId: room.id });
  }
  return room;
}

// Join an always-open video room. Entitlement is re-checked server-side EVERY
// time; the video call link is minted lazily on first join and then shared by
// everyone who jumps in (that's what makes it a persistent "room").
export async function joinVideoRoom(
  ctx: RoomAccessContext,
  roomId: string,
): Promise<{ join_url: string | null }> {
  const room = await CommunityRoom.findByPk(roomId);
  if (!room) throw notFoundError('Room not found');
  if (!room.is_video) throw validationError('This room is not a video room');
  const membership = await getMembership(roomId, ctx.enrollmentId);
  if (!canJoinMeeting(room, ctx, membership)) throw forbiddenError('You are not authorized to join this room');

  // A stored link is kept unless Zoom itself says the meeting no longer exists.
  // 'unknown' (Zoom slow/down, non-Zoom link) keeps it: an outage must never swap a
  // working link. A 'dead' link already strands everyone, so replacing it moves
  // nobody. Found live 2026-11-13: "Invalid meeting ID" on the AI Friday link.
  const deadLink = room.meeting_link && (await checkRoomLink(room.meeting_link)) === 'dead'
    ? room.meeting_link
    : null;
  if (room.meeting_link && !deadLink) return { join_url: room.meeting_link };

  // First join provisions a persistent video-call link (1-year window; the
  // link stays joinable). Best-effort — surface no link rather than error if
  // the provider is down. No provider name passed — defer to the factory's
  // default (Zoom) rather than hardcoding one, which is what silently kept
  // minting Google Meet links here even after the rest of the app switched.
  const provider = getMeetingProvider();
  const now = new Date();
  const end = new Date(now.getTime() + 365 * 24 * 60 * 60 * 1000);
  // Which Zoom identity this room's year-long meeting belongs to. A Zoom user hosts
  // one meeting at a time, so rooms sharing a host cannot be live at the same time —
  // reserved here, before the call, and null while the pool is empty (unchanged
  // behavior: the provider then falls back to the single configured host).
  const hostEmail = await reserveRoomHost(room.id);
  const result = await provider.createMeeting({
    title: `Colaberry Rooms — ${room.name}`,
    description: room.description || 'Always-open community video room',
    startAt: now,
    endAt: end,
    timezone: 'America/Chicago',
    // The idempotency ledger keys on this id. A replacement keys on the dead meeting,
    // so two people clicking at once mint ONE new meeting, and a heal never gets the
    // dead meeting handed back from the original `room-<id>` ledger row.
    requestId: deadLink ? `room-${room.id}-heal-${extractZoomMeetingId(deadLink) ?? 'x'}` : `room-${room.id}`,
    ...(hostEmail ? { hostEmail } : {}),
  });
  if (result.joinUrl) await room.update({ meeting_link: result.joinUrl });
  log(deadLink ? 'warn' : 'info', deadLink ? 'video_room_link_healed' : 'video_room_join', {
    room_id: roomId,
    has_link: !!result.joinUrl,
    ...(deadLink ? { dead_meeting_id: extractZoomMeetingId(deadLink) } : {}),
  });
  // If a heal fails to mint, return null rather than the dead link: handing it out
  // would only reproduce "Invalid meeting ID". The UI shows "try again" on null.
  return { join_url: result.joinUrl };
}

// Delete a room (owner or admin). Blocked when it has any upcoming sessions, and
// never for the seeded default rooms. Hard-deletes the room + its data.
export async function deleteRoom(ctx: RoomAccessContext, roomId: string): Promise<void> {
  const room = await CommunityRoom.findByPk(roomId);
  if (!room) throw notFoundError('Room not found');
  if (room.is_system) throw forbiddenError('Default rooms cannot be deleted');
  if (room.owner_enrollment_id !== ctx.enrollmentId && !ctx.isAdmin) {
    throw forbiddenError('Only the room owner can delete it');
  }
  const upcoming = await RoomBooking.count({
    where: {
      room_id: roomId,
      state: { [Op.in]: ['pending_approval', 'scheduled', 'lobby_open', 'live'] },
      start_at: { [Op.gt]: new Date() },
    },
  });
  if (upcoming > 0) throw conflictError('This room has upcoming sessions — cancel them first.');

  // The bookings about to be destroyed, read before they are gone.
  //
  // Note what the guard above does and does not stop: it counts only bookings that
  // have not STARTED yet, so a room whose rehearsal is in the past deletes cleanly.
  // `presentation_attempts.booking_id` has no foreign key and no cascade, so those
  // attempts would be left pointing at rows that no longer exist, and the slot
  // reservations that blocked the host's time would stay `held` forever. Detaching
  // first is what keeps a deleted room from costing a student their next rehearsal.
  //
  // Deliberately not swallowed: if this fails the room is NOT deleted, which leaves
  // the data consistent and the student able to try again.
  const doomed = await RoomBooking.findAll({ where: { room_id: roomId }, attributes: ['id'] });
  const { detachAttemptsForRoom } = await import('../presentation/presentationRoomDetach');
  const detached = await detachAttemptsForRoom(
    roomId,
    doomed.map((b) => String(b.id)),
    'room_deleted',
  );

  await Promise.all([
    RoomMembership.destroy({ where: { room_id: roomId } }),
    RoomMessage.destroy({ where: { room_id: roomId } }),
    RoomBooking.destroy({ where: { room_id: roomId } }),
  ]);
  await room.destroy();
  log('info', 'room_deleted', {
    room_id: roomId,
    by: ctx.enrollmentId,
    bookings_removed: doomed.length,
    attempts_detached: detached.attempts,
    slots_released: detached.slots,
  });
}
