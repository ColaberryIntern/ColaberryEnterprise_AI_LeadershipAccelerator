import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { requireParticipant } from '../middlewares/participantAuth';
import { campusOnFor } from '../services/campus/campusPilot';
import { recordTourStep, recordGuidanceEvent, readFinishedTours } from '../services/campus/campusActivityService';
import { logFailure } from './campusRoutes';

/**
 * POST /api/portal/campus/tour/progress { tour, stop, total, finished? } -> 204 (Explorer Growth, Ali 2026-10-26: "how many tours have
 * been taken and how many steps of how many completed"). The campus sends it as a learner reaches each stop and when they finish.
 * Participant-authed and behind the campus pilot like every campus route; the learner comes ONLY from the token, and read-only
 * "view as" tokens are refused for every POST by requireParticipant, so staff previews never count. Idempotent (campusActivityService).
 * A stop past the total is refused (400); the furthest stop never moves back. FAILURE: a database error answers 500; the browser does
 * not retry (the next stop, or the finish, carries the same information).
 */
export const TourProgressBody = z.object({
  tour: z.enum(['member', 'explorer', 'business']),
  stop: z.number().int().min(1).max(30),
  total: z.number().int().min(1).max(30),
  finished: z.boolean().optional(),
}).strict().refine((b) => b.stop <= b.total, { message: 'stop is past the end of the tour' });

export async function postTourProgressRoute(req: Request, res: Response): Promise<void> {
  const parsed = TourProgressBody.safeParse(req.body ?? {});
  if (!parsed.success) { res.status(400).json({ error: 'Invalid body', error_class: 'ValidationFailed' }); return; }
  if (!campusOnFor(req)) { res.status(403).json({ error: 'The campus is not enabled for this account', error_class: 'CampusNotEnabled' }); return; }
  try {
    await recordTourStep(req.participant!.sub, { ...parsed.data, finished: parsed.data.finished === true });
    res.status(204).end();
  } catch (err) {
    logFailure('campus_tour_progress_failed', err);
    res.status(500).json({ error: 'Could not record the tour step', error_class: 'TourProgressUnavailable' });
  }
}

/**
 * Aleem's onboarding principle 5 (2026-12-04): "Measurable: we track tour completion, checklist progress and where users drop off".
 *
 * POST /api/portal/campus/guidance/event { event_id, event, surface, tour?, stop?, total?, source? } -> 204. One guidance event (a tour
 * started, paused, dismissed, replayed; an offer snoozed; a hint dismissed; a sign clicked). Every field is a closed enum or a bounded
 * int, so nothing free-form is stored. Same auth and pilot rule as tour progress; view-as POSTs are refused by requireParticipant.
 * Idempotent on event_id. FAILURE: 500; the browser drops the event.
 *
 * GET /api/portal/campus/tour/progress -> { finished: tour[] }: the tours this learner finished, so a new device does not offer a
 * tour they already took. FAILURE: 500; the browser keeps its own record.
 */
export const GUIDANCE_EVENTS = [
  'tour_started', 'tour_resumed', 'tour_replayed', 'tour_stop', 'tour_paused', 'tour_dismissed', 'tour_finished',
  'offer_shown', 'offer_snoozed', 'guidance_dismissed', 'sign_clicked', 'today_button_clicked',
] as const;
export const GUIDANCE_SURFACES = ['tour', 'tour_offer', 'today_card', 'start_here', 'today_button', 'cheer'] as const;
export const TOUR_SOURCES = ['gate', 'side_panel', 'phone_peek', 'list_view', 'admissions_room', 'today_page', 'deep_link', 'rail', 'map'] as const;

export const GuidanceEventBody = z.object({
  event_id: z.string().uuid(),
  event: z.enum(GUIDANCE_EVENTS),
  surface: z.enum(GUIDANCE_SURFACES),
  tour: z.enum(['member', 'explorer', 'business']).optional(),
  stop: z.number().int().min(1).max(30).optional(),
  total: z.number().int().min(1).max(30).optional(),
  source: z.enum(TOUR_SOURCES).optional(),
}).strict().refine((b) => b.stop === undefined || b.total === undefined || b.stop <= b.total, { message: 'stop is past the end of the tour' });

export async function postGuidanceEventRoute(req: Request, res: Response): Promise<void> {
  const parsed = GuidanceEventBody.safeParse(req.body ?? {});
  if (!parsed.success) { res.status(400).json({ error: 'Invalid body', error_class: 'ValidationFailed' }); return; }
  if (!campusOnFor(req)) { res.status(403).json({ error: 'The campus is not enabled for this account', error_class: 'CampusNotEnabled' }); return; }
  const b = parsed.data;
  try {
    await recordGuidanceEvent(req.participant!.sub, {
      eventId: b.event_id, event: b.event, surface: b.surface,
      tour: b.tour ?? null, stop: b.stop ?? null, total: b.total ?? null, source: b.source ?? null,
    });
    res.status(204).end();
  } catch (err) {
    logFailure('campus_guidance_event_failed', err);
    res.status(500).json({ error: 'Could not record the guidance event', error_class: 'GuidanceEventUnavailable' });
  }
}

export async function getTourProgressRoute(req: Request, res: Response): Promise<void> {
  if (!campusOnFor(req)) { res.status(403).json({ error: 'The campus is not enabled for this account', error_class: 'CampusNotEnabled' }); return; }
  try {
    res.json({ finished: await readFinishedTours(req.participant!.sub) });
  } catch (err) {
    logFailure('campus_tour_progress_read_failed', err);
    res.status(500).json({ error: 'Could not read tour progress', error_class: 'TourProgressUnavailable' });
  }
}

const router = Router();
router.post('/api/portal/campus/tour/progress', requireParticipant, postTourProgressRoute);
router.get('/api/portal/campus/tour/progress', requireParticipant, getTourProgressRoute);
router.post('/api/portal/campus/guidance/event', requireParticipant, postGuidanceEventRoute);
export default router;
