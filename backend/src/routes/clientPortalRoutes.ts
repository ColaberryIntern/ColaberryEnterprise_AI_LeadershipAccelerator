/**
 * Client side of the Enterprise Client Portal (EP1.1 onward): /api/portal/client/...
 *
 * `portal-status` is the one route that is not behind the per-client switch: the /ai-project page asks
 * it which page to draw, and it answers `{ enabled: false }` (never 404) for anyone whose company has
 * not been opened. Every other route added here goes behind requireParticipant + requireClientPortal,
 * which take the company from the session and answer 404 while the switch is off.
 */
import { createHash } from 'crypto';
import { Router, Request, Response, NextFunction } from 'express';
import { requireParticipant } from '../middlewares/participantAuth';
import { portalStatusFor } from '../services/clientPortal/clientPortalSwitch';
import { z } from 'zod';
import { requireClientPortal, requirePortalRole, requirePortalScreen } from '../services/clientPortal/clientPortalAccess';
import { clientFilesScreen, clientUpload, clientDownload } from '../services/clientPortal/clientFilesView';
import { withPortalUpload, uploadFields, sendStoredFile } from './clientPortalUploadHandler';
import { clientMeetingsScreen } from '../services/clientPortal/clientMeetingsView';
import { meetingSlots, bookClientMeeting, rescheduleClientMeeting } from '../services/clientPortal/clientPortalMeetings';
import { ScheduleRefused, CalendarUnavailable } from '../services/enterpriseIntake/enterpriseIntakeSchedule';
import { clientTeamScreen } from '../services/clientPortal/clientTeam';
import { createAccessRequest, inviteSchema, accessRequestSchema } from '../services/clientPortal/clientTeamWrites';
import { inviteThroughSeats } from '../services/clientPortal/clientTrainingWrites';
import { TrainingRefused } from '../services/clientPortal/trainingShared';
import { clientHome } from '../services/clientPortal/clientHome';
import { clientProject } from '../services/clientPortal/clientMilestones';

const router = Router();

router.get('/api/portal/client/portal-status', requireParticipant, async (req: Request, res: Response, next: NextFunction) => {
  try {
    res.json(await portalStatusFor(req.participant!.sub));
  } catch (err) {
    next(err);
  }
});

// EP1.2: Home. Demo links inside are short-lived, so never cache.
router.get('/api/portal/client/home', requireParticipant, requireClientPortal, async (req: Request, res: Response, next: NextFunction) => {
  try {
    res.set('Cache-Control', 'no-store');
    res.json(await clientHome(req.clientPortal!.orgId));
  } catch (err) {
    next(err);
  }
});

// EP1.3: Project and demo (client-visible milestones only; demo links are short-lived, so never cache).
router.get('/api/portal/client/project', requireParticipant, requireClientPortal, requirePortalScreen('project'), async (req: Request, res: Response, next: NextFunction) => {
  try {
    res.set('Cache-Control', 'no-store');
    res.json(await clientProject(req.clientPortal!.orgId));
  } catch (err) {
    next(err);
  }
});

// EP1.5: Files and requests. Upload needs contributor or admin (a viewer reads and downloads only).
router.get('/api/portal/client/files', requireParticipant, requireClientPortal, requirePortalScreen('files'), async (req: Request, res: Response, next: NextFunction) => {
  try {
    res.set('Cache-Control', 'no-store');
    res.json(await clientFilesScreen(req.clientPortal!.orgId));
  } catch (err) {
    next(err);
  }
});

router.post('/api/portal/client/files', requireParticipant, requireClientPortal, requirePortalScreen('files'), requirePortalRole('contributor'), withPortalUpload(async (req, file) => {
  const fields = uploadFields.parse(req.body || {});
  return clientUpload(req.clientPortal!.orgId, req.participant!.sub, fields.requestId ?? null, file);
}));

router.get('/api/portal/client/files/:fid/download', requireParticipant, requireClientPortal, requirePortalScreen('files'), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const fid = z.string().uuid().safeParse(req.params.fid);
    if (!fid.success) { res.status(400).json({ error: 'Invalid file id' }); return; }
    const file = await clientDownload(req.clientPortal!.orgId, fid.data);
    if (!file) { res.status(404).json({ error: 'File not found' }); return; }
    await sendStoredFile(res, file);
  } catch (err) {
    next(err);
  }
});

// EP1.6: Meetings. Anyone in the portal sees meetings and published recaps; booking and moving need contributor or admin.
const startBody = z.object({ start: z.string().datetime({ offset: true }) }).strict();

/** Booking refusals keep their own status (bad time 400, taken / busy 409, not found 404); the calendar down is 503. */
function meetingError(res: Response, err: unknown): boolean {
  if (err instanceof z.ZodError) { res.status(400).json({ error: 'Pick one of the times shown.', issues: err.issues }); return true; }
  if (err instanceof ScheduleRefused) { res.status(err.http).json({ error: err.message, code: err.code }); return true; }
  if (err instanceof CalendarUnavailable) { res.status(503).json({ error: 'The calendar is not answering right now. Please try again in a minute.', code: 'calendar_unavailable' }); return true; }
  return false;
}
const meetingRoute = (fn: (req: Request) => Promise<unknown>) => async (req: Request, res: Response, next: NextFunction) => {
  try {
    res.set('Cache-Control', 'no-store');
    res.json(await fn(req));
  } catch (err) {
    if (!meetingError(res, err)) next(err);
  }
};

router.get('/api/portal/client/meetings', requireParticipant, requireClientPortal, meetingRoute((req) => clientMeetingsScreen(req.clientPortal!.orgId)));
router.get('/api/portal/client/meetings/slots', requireParticipant, requireClientPortal, meetingRoute((req) => meetingSlots(req.clientPortal!.orgId)));
router.post('/api/portal/client/meetings', requireParticipant, requireClientPortal, requirePortalRole('contributor'),
  meetingRoute(async (req) => ({ meeting: await bookClientMeeting(req.clientPortal!.orgId, req.participant!.sub, startBody.parse(req.body).start) })));
router.post('/api/portal/client/meetings/:mid/reschedule', requireParticipant, requireClientPortal, requirePortalRole('contributor'),
  meetingRoute(async (req) => ({
    meeting: await rescheduleClientMeeting(req.clientPortal!.orgId, req.participant!.sub, z.string().uuid().parse(req.params.mid), startBody.parse(req.body).start),
  })));

// EP1.7: Team and access. Anyone in the portal sees the team; only a portal admin invites; contributors ask for access.
const jsonRoute = (fn: (req: Request) => Promise<unknown>) => async (req: Request, res: Response, next: NextFunction) => {
  try {
    res.set('Cache-Control', 'no-store');
    res.json(await fn(req));
  } catch (err) {
    if (err instanceof z.ZodError) { res.status(400).json({ error: 'Invalid request', issues: err.issues }); return; }
    if (err instanceof TrainingRefused) { res.status(err.status).json({ error: err.message }); return; }
    next(err);
  }
};
router.get('/api/portal/client/team', requireParticipant, requireClientPortal, jsonRoute((req) => clientTeamScreen(req.clientPortal!.orgId)));
router.post('/api/portal/client/team/invite', requireParticipant, requireClientPortal, requirePortalRole('admin'),
  // EP3.2: a colleague invited here joins the training roster and takes a seat, so it goes through the same seat decision
  // (past the seat count it waits for Colaberry's approval and no email is sent). The key is a hash of the email: one invite each.
  jsonRoute(async (req) => {
    const input = inviteSchema.parse(req.body);
    // A short stable key (an email can be 254 characters; client_key holds 64).
    const clientKey = `team:${createHash('sha256').update(input.email).digest('hex').slice(0, 40)}`;
    return { email: input.email, role: input.role, ...(await inviteThroughSeats(req.clientPortal!.orgId, req.participant!.sub, { ...input, clientKey })) };
  }));
router.post('/api/portal/client/access-requests', requireParticipant, requireClientPortal, requirePortalRole('contributor'),
  jsonRoute((req) => createAccessRequest(req.clientPortal!.orgId, req.participant!.sub, accessRequestSchema.parse(req.body))));

export default router;
