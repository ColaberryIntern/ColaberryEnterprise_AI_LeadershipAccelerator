import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { requireSchoolStudent } from './boardSchoolGuard';
import { loadStories } from '../../services/board/boardStories';
import { ensureSupportRoom } from '../../services/board/schoolSupportRoom';
import { sendValidated, logFailure } from '../campusRoutes';
import { fail } from './boardRouteKit';

/**
 * SYNAPSE School routes that are the board's own (not bridged to a portal route). All behind requireBoard (mounted
 * before) + requireSchoolStudent, all acting only as `req.board.student`.
 *
 *   GET /api/board/school/stories   SE1.3: the stories of the student's ACTIVE project (enrollments.active_project_id),
 *                                    with "Your turn" and due dates (boardStories.toStories), plus where to see it on the
 *                                    website. The project id is read fresh on every call (the identity's copy is cached
 *                                    up to a day, and a student who just published must see their stories at once).
 *
 *   GET /api/board/school/connect   SE1.4: the batch's #support room (created on first open, exactly one per cohort;
 *                                    schoolSupportRoom.ts). Everything else in Connect (rooms, messages, presence, DMs)
 *                                    is the portal's own, through the bridge.
 *
 * Failure: a database error is logged and answered 500 with one sentence (boardRouteKit.fail). The only write is /connect's
 * first-open #support room insert, which is idempotent (one room per cohort, race-safe).
 */
const router = Router();

const StoryOut = z.object({
  id: z.string(), projectId: z.string(), storyId: z.string().nullable(), title: z.string(), status: z.string(), position: z.number(),
  verified: z.boolean(), verifiedAt: z.string().nullable(), dueOn: z.string().nullable(), blockedBy: z.array(z.string()),
  release: z.string().nullable(), isTurn: z.boolean(),
}).strict();
// SW5.2: the AI support members (Reese, Dara, Maya) as the campus help desk lists them for THIS student: Dara only for a badge
// that opens her floor, Maya only for an audience that may see her (getStaffDesks). enrollmentId is null when the desk is
// off duty, so nothing opens a conversation that would get no answer.
const AiOut = z.object({ id: z.enum(['reese', 'dara', 'maya']), name: z.string(), title: z.string(), enrollmentId: z.string().nullable() }).strict();
export const ConnectOut = z.object({ cohortId: z.string().nullable(), supportRoomId: z.string().nullable(), aiSupport: z.array(AiOut) }).strict();
export type AiSupport = z.infer<typeof AiOut>;
export const StoriesOut = z.object({ projectId: z.string().nullable(), stories: z.array(StoryOut), portalUrl: z.string() }).strict();

export interface SchoolRouteDeps {
  activeProjectId(enrollmentId: string): Promise<string | null>;
  supportRoom(cohortId: string): Promise<{ id: string }>;
  /** Optional so existing callers and fakes keep working; absent = no AI support listed. */
  aiSupport?(enrollmentId: string): Promise<AiSupport[]>;
}

export const sqlSchoolRouteDeps: SchoolRouteDeps = {
  async activeProjectId(enrollmentId) {
    const { default: Enrollment } = await import('../../models/Enrollment');
    const row = await Enrollment.findByPk(enrollmentId, { attributes: ['id', 'active_project_id'] });
    return row?.active_project_id ? String(row.active_project_id) : null;
  },
  supportRoom: (cohortId) => ensureSupportRoom(cohortId),
  async aiSupport(enrollmentId) {
    const { getStaffDesks } = await import('../../services/campus/campusStaffDesks');
    const { desks } = await getStaffDesks(enrollmentId);
    return desks.map((d) => ({ id: d.id, name: d.name, title: d.title, enrollmentId: d.enrollment_id }));
  },
};

export function schoolRoutes(deps: SchoolRouteDeps = sqlSchoolRouteDeps): Router {
  const r = Router();
  r.get('/api/board/school/stories', requireSchoolStudent, async (req: Request, res: Response) => {
    try {
      const projectId = await deps.activeProjectId(req.board!.student!.enrollmentId);
      const stories = projectId ? (await loadStories([projectId])).get(projectId) ?? [] : [];
      sendValidated(res, StoriesOut, { projectId, stories, portalUrl: '/portal/projects' }, 'board_school_stories');
    } catch (err) { fail(res, err, 'board_school_stories_failed'); }
  });
  r.get('/api/board/school/connect', requireSchoolStudent, async (req: Request, res: Response) => {
    try {
      const cohortId = req.board!.student!.cohortId;
      const supportRoomId = cohortId ? (await deps.supportRoom(cohortId)).id : null; // no batch yet: no support room to show
      // A failed desk lookup is logged and lists no AI support; it never fails Connect itself.
      let aiSupport: AiSupport[] = [];
      if (deps.aiSupport) { try { aiSupport = await deps.aiSupport(req.board!.student!.enrollmentId); } catch (err) { logFailure('board_school_ai_support_failed', err); } }
      sendValidated(res, ConnectOut, { cohortId, supportRoomId, aiSupport }, 'board_school_connect');
    } catch (err) { fail(res, err, 'board_school_connect_failed'); }
  });
  return r;
}

router.use(schoolRoutes());
export default router;
