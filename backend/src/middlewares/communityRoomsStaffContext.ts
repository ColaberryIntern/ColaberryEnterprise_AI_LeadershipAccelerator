import { Request, Response, NextFunction } from 'express';
import { isStaffEnrollment } from '../services/access/staffAccess';
import { isPrivateCohortId } from '../services/privateCohort/privateCohort';

// Populates req.participant.isStaff for the Community Rooms surface. Must run
// after requireParticipant (needs req.participant.sub). This is the single
// place Rooms learns "is this participant staff" — communityRoomsController's
// ctxOf() reads it synchronously so the ~25 existing call sites don't need to
// become async. Fail-safe to false on lookup error (isStaffEnrollment's own
// contract), so a DB blip never silently grants staff-only actions.
//
// It also learns whether the viewer is in a private cohort. That lookup fails CLOSED: on an error the
// viewer is treated as private, so they briefly see fewer rooms rather than someone seeing too many.
export async function attachCommunityStaffContext(req: Request, _res: Response, next: NextFunction): Promise<void> {
  const enrollmentId = req.participant?.sub;
  req.participant!.isStaff = enrollmentId ? await isStaffEnrollment(enrollmentId) : false;
  try {
    req.participant!.privateCohort = await isPrivateCohortId(req.participant?.cohort_id);
  } catch (err) {
    req.participant!.privateCohort = true;
    console.error(JSON.stringify({ timestamp: new Date().toISOString(), level: 'error', service: 'community-rooms', event: 'private_cohort_lookup_failed',
      outcome: 'failure', error_class: (err as Error)?.name || 'UnknownError', context: { enrollment_id: enrollmentId } }));
  }
  next();
}
