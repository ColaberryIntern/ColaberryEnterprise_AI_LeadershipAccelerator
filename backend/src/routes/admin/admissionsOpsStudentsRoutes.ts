import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { requireSection } from '../../middlewares/authMiddleware';
import { buildStudentsSample } from '../../services/admissionsOps/students/rosterSample';
import { SearchParams } from '../../services/admissionsOps/students/searchQuery';
import { searchStudents } from '../../services/admissionsOps/students/studentSearch';
import { StudentsPayload, ViewFilters } from '../../services/admissionsOps/students/studentsSchema';
import { buildStudent360 } from '../../services/admissionsOps/students/student360';
import { Student360Params, Student360Payload } from '../../services/admissionsOps/students/student360Schema';
import { deleteView, listViews, saveView } from '../../services/admissionsOps/students/savedViews';
import { SystemId } from '../../services/admissionsOps/todaySchema';
import { logFailure, sendValidated } from '../campusRoutes';
import { callerOf } from './admissionsOpsAgentRoutes';

/**
 * Students and universal search (AO4.1), under /api/admin/admissions-ops (mgmtSectionGate maps it; requireSection on
 * each route).
 *   GET    /students                the Students list (the invented sample until Release 3; `sample: true`)
 *   GET    /students/search?q=&by=  universal search, read live against every connected system (studentSearch.ts)
 *   GET    /students/:ref/360       Student 360 (AO4.2): one student read from every system (student360.ts)
 *   GET    /saved-views             the caller's own saved views
 *   POST   /saved-views             save (or update by name) one of the caller's views; a person only
 *   DELETE /saved-views/:id         delete one of the caller's own views; a person only
 * Search text is Zod-validated (1 to 200 characters) and only ever passed on as a bound parameter.
 */
const Hit = z.object({ system: SystemId, system_id: z.string(), display_name: z.string(), email: z.string().nullable(), phone: z.string().nullable(), enterprise_ref: z.string().nullable() });
const SearchResponse = z.object({ query: z.string(), by: z.string(), hits: z.array(Hit), not_connected: z.array(SystemId), skipped: z.array(z.object({ system: SystemId, error_class: z.string() })) });
const View = z.object({ id: z.string(), name: z.string(), filters: ViewFilters, updated_at: z.string() });
const SaveBody = z.object({ name: z.string().trim().min(1).max(80), filters: ViewFilters }).strict();
const IdParams = z.object({ id: z.string().uuid() });

const ownerOf = (req: Request) => callerOf(req).onBehalfOf;
function refuseAgent(req: Request, res: Response): boolean {
  if (callerOf(req).actor !== 'agent') return false;
  res.status(403).json({ error: 'Saved views are kept by a person.' });
  return true;
}

export function getStudents(_req: Request, res: Response): void {
  try { sendValidated(res, StudentsPayload, buildStudentsSample(new Date()), 'admissions_ops_students'); }
  catch (err) { logFailure('admissions_ops_students_failed', err); res.status(500).json({ error: 'Students did not load.' }); }
}

export async function getSearch(req: Request, res: Response): Promise<void> {
  const p = SearchParams.safeParse(req.query);
  if (!p.success) { res.status(400).json({ error: p.error.issues[0]?.message ?? 'Malformed search.' }); return; }
  try { sendValidated(res, SearchResponse, await searchStudents(p.data.q, p.data.by), 'admissions_ops_search'); }
  catch (err) { logFailure('admissions_ops_search_failed', err); res.status(500).json({ error: 'Search did not finish. No results are shown rather than a partial list.' }); }
}

export async function get360(req: Request, res: Response): Promise<void> {
  const p = Student360Params.safeParse(req.params);
  if (!p.success) { res.status(400).json({ error: 'Malformed student reference.' }); return; }
  try {
    const out = await buildStudent360(p.data.ref);
    if (!out) { res.status(404).json({ error: 'No such student.' }); return; }
    sendValidated(res, Student360Payload, out, 'admissions_ops_student_360');
  } catch (err) { logFailure('admissions_ops_student_360_failed', err); res.status(500).json({ error: 'This student did not load. Nothing is shown rather than a partial record.' }); }
}

export async function getViews(req: Request, res: Response): Promise<void> {
  try { sendValidated(res, z.object({ views: z.array(View) }), { views: await listViews(ownerOf(req)) }, 'admissions_ops_saved_views'); }
  catch (err) { logFailure('admissions_ops_saved_views_failed', err); res.status(500).json({ error: 'Saved views did not load.' }); }
}

export async function postView(req: Request, res: Response): Promise<void> {
  if (refuseAgent(req, res)) return;
  const b = SaveBody.safeParse(req.body);
  if (!b.success) { res.status(400).json({ error: 'A view needs a name (up to 80 characters) and known filters only.' }); return; }
  try { sendValidated(res, View, await saveView(ownerOf(req), b.data.name, b.data.filters), 'admissions_ops_saved_view_save'); }
  catch (err) { logFailure('admissions_ops_saved_view_save_failed', err); res.status(500).json({ error: 'The view was not saved.' }); }
}

export async function removeView(req: Request, res: Response): Promise<void> {
  if (refuseAgent(req, res)) return;
  const p = IdParams.safeParse(req.params);
  if (!p.success) { res.status(400).json({ error: 'Malformed view id.' }); return; }
  try {
    const r = await deleteView(ownerOf(req), p.data.id);
    if (r === 'gone') { res.status(404).json({ error: 'No such view.' }); return; }
    res.status(204).end();
  } catch (err) { logFailure('admissions_ops_saved_view_delete_failed', err); res.status(500).json({ error: 'The view was not deleted.' }); }
}

const router = Router();
const guard = requireSection('admissions_ops');
router.get('/api/admin/admissions-ops/students', guard, getStudents);
router.get('/api/admin/admissions-ops/students/search', guard, getSearch);
router.get('/api/admin/admissions-ops/students/:ref/360', guard, get360);
router.get('/api/admin/admissions-ops/saved-views', guard, getViews);
router.post('/api/admin/admissions-ops/saved-views', guard, postView);
router.delete('/api/admin/admissions-ops/saved-views/:id', guard, removeView);

export default router;
