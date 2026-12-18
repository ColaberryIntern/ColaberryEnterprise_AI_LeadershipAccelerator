/**
 * WC2.2 grade-1 fix (CC-20261205-sch1): an office channel's portal room is INVISIBLE to students, through the portal's own
 * real code (roomEntitlementService.roomVisibility, roomService.listRoomsForViewer and getRoomForViewer), not a rule of ours.
 * The first build used privacy 'private', which the portal lists to every student as a locked shell with "Request access".
 */
// Nobody here is in a private cohort; the viewer lookup reads the cohort through the model index.
jest.mock('../../../models', () => ({ Cohort: { findByPk: jest.fn().mockResolvedValue(null), findAll: jest.fn().mockResolvedValue([]) } }));
jest.mock('../../communityRooms/roomOutboxService', () => ({ emitRoomEvent: jest.fn() }));
jest.mock('../../../models/CommunityRoom', () => ({ __esModule: true, default: { findAll: jest.fn(), findByPk: jest.fn() } }));
jest.mock('../../../models/RoomMembership', () => ({ __esModule: true, default: { findAll: jest.fn(), findOne: jest.fn() } }));
jest.mock('../../../models/RoomBooking', () => ({ __esModule: true, default: {} }));
jest.mock('../../../models/RoomMessage', () => ({ __esModule: true, default: {} }));
jest.mock('../../../models/LiveSession', () => ({ __esModule: true, default: {} }));

import CommunityRoom from '../../../models/CommunityRoom';
import RoomMembership from '../../../models/RoomMembership';
import { getRoomForViewer, listRoomsForViewer } from '../../communityRooms/roomService';
import { canPost, canReadContent, roomVisibility, type RoomAccessContext } from '../../communityRooms/roomEntitlementService';
import { channelRoomDefaults } from '../officeChannels';

const roomFindAll = (CommunityRoom as unknown as { findAll: jest.Mock }).findAll;
const roomFindByPk = (CommunityRoom as unknown as { findByPk: jest.Mock }).findByPk;
const memFindAll = (RoomMembership as unknown as { findAll: jest.Mock }).findAll;
const memFindOne = (RoomMembership as unknown as { findOne: jest.Mock }).findOne;

const officeRoom = () => ({ id: 'room-office', created_at: new Date(), ...channelRoomDefaults({ key: 'announcements', name: 'announcements', topic: null }) }) as never;
const publicRoom = () => ({ id: 'room-public', slug: 'lounge', privacy: 'public', status: 'active', room_type: 'persistent', name: 'Lounge', category: 'social', metadata: {} }) as never;
const STUDENT: RoomAccessContext = { enrollmentId: 'e-student', cohortId: 'cohort-1' };
const NO_COHORT_STUDENT: RoomAccessContext = { enrollmentId: 'e-other', cohortId: null };
const ADMIN_SHAPED: RoomAccessContext = { enrollmentId: 'e-staff', cohortId: null, isAdmin: true };

beforeEach(() => { jest.clearAllMocks(); memFindAll.mockResolvedValue([]); memFindOne.mockResolvedValue(null); });

it('the defaults are cohort privacy with no linked cohort', () => {
  expect(channelRoomDefaults({ key: 'rules', name: 'rules', topic: null })).toMatchObject({ privacy: 'cohort', linked_cohort_id: null, slug: 'office-rules' });
});

it('roomVisibility is hidden for a student (with or without a cohort, no membership); full only for the admin-shaped context', () => {
  for (const ctx of [STUDENT, NO_COHORT_STUDENT]) {
    expect(roomVisibility(officeRoom(), ctx, null)).toBe('hidden');
    expect(canReadContent(officeRoom(), ctx, null)).toBe(false);
  }
  expect(roomVisibility(officeRoom(), ADMIN_SHAPED, null)).toBe('full');
  expect(canPost(officeRoom(), ADMIN_SHAPED, null)).toBe(true);
});

it('listRoomsForViewer never returns it to a student (not even as a locked shell), while a public room still lists', async () => {
  roomFindAll.mockResolvedValue([officeRoom(), publicRoom()]);
  const out = await listRoomsForViewer(STUDENT);
  expect(out.map((x) => (x.room as { id: string }).id)).toEqual(['room-public']);
  expect(JSON.stringify(out)).not.toContain('office-announcements');
});

it('getRoomForViewer is a 404 for a student who opens it by id', async () => {
  roomFindByPk.mockResolvedValue(officeRoom());
  await expect(getRoomForViewer(STUDENT, 'room-office')).rejects.toMatchObject({ message: 'Room not found' });
});

it('CONTROL: the old privacy (private) WAS listed to the student as a shell, which is the leak this fixes', async () => {
  roomFindAll.mockResolvedValue([{ ...(officeRoom() as object), privacy: 'private' }]);
  const out = await listRoomsForViewer(STUDENT);
  expect(out.map((x) => x.visibility)).toEqual(['shell']);
});
