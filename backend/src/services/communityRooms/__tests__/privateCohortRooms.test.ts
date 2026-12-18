/** A private-cohort viewer and public rooms. Everyone else's access is unchanged. */
import { isEligible, roomVisibility } from '../roomEntitlementService';
import type CommunityRoom from '../../../models/CommunityRoom';
import type RoomMembership from '../../../models/RoomMembership';

const room = (over: Record<string, unknown>) => ({ privacy: 'public', slug: 'social', linked_cohort_id: null, status: 'active', ...over }) as unknown as CommunityRoom;
const priv = { enrollmentId: 'e-1', cohortId: 'c-private', privateCohort: true };
const other = { enrollmentId: 'e-2', cohortId: 'c-public', privateCohort: false };

it('a private member does not see public rooms', () => {
  expect(isEligible(room({}), priv, null)).toBe(false);
  expect(roomVisibility(room({}), priv, null)).toBe('hidden');
});
it('but keeps their own rooms, rooms they were added to, the shared library, and staff keep everything', () => {
  expect(isEligible(room({ linked_cohort_id: 'c-private' }), priv, null)).toBe(true);
  expect(isEligible(room({}), priv, { access_state: 'active' } as unknown as RoomMembership)).toBe(true);
  expect(isEligible(room({ slug: 'global-library' }), priv, null)).toBe(true);
  expect(isEligible(room({}), { ...priv, isAdmin: true }, null)).toBe(true);
});
it('other students keep public rooms and never see the private cohort room', () => {
  expect(roomVisibility(room({}), other, null)).toBe('full');
  expect(roomVisibility(room({ privacy: 'cohort', linked_cohort_id: 'c-private' }), other, null)).toBe('hidden');
});
