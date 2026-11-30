import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { requireSection } from '../../middlewares/authMiddleware';
import { DEFAULT_THRESHOLDS, ThresholdsInput, readThresholds, saveThresholds } from '../../services/admissionsOps/alerts/thresholds';
import { listSettingChanges } from '../../services/admissionsOps/alerts/settingAudit';
import { ScheduleInput, briefingFor, readSchedule, saveSchedule } from '../../services/admissionsOps/briefing/briefingService';
import { mayEditTargets } from '../../services/admissionsOps/today/targets';
import { logFailure, sendValidated } from '../campusRoutes';
import { callerOf } from './admissionsOpsAgentRoutes';

/**
 * The morning briefing and the settings that drive it (AO8.3), under /api/admin/admissions-ops (requireSection on each).
 *   GET /briefing             today's stored briefing for the signed-in person (null when not on the list or not due)
 *   GET /settings/alerts      the alert thresholds, the briefing schedule, whether the caller may edit, and the audit
 *   PUT /settings/thresholds  owner or admin; validated; every save audited
 *   PUT /settings/briefing    owner or admin; a Central time and the recipients; every save audited
 */
const Iso = z.string().datetime({ offset: true });
const Body = z.object({ day: z.string(), total: z.number().int(), by_section: z.array(z.object({ section: z.string(), n: z.number().int() }).strict()),
  start_with: z.array(z.object({ alert_id: z.string(), section: z.string(), subject: z.string(), reason: z.string() }).strict()).max(3), headline: z.string().min(1) }).strict();
const Briefing = z.object({ briefing: z.object({ body: Body, created_at: Iso }).strict().nullable(), schedule_time: z.string() }).strict();
const Thresholds = z.object({ paid_window_days: z.number().int(), registered_window_days: z.number().int(), inactive_days: z.number().int(), long_idle_days: z.number().int(),
  renewal_annual_days: z.number().int(), renewal_monthly_days: z.number().int() }).strict();
const Settings = z.object({ thresholds: Thresholds, defaults: Thresholds, schedule: z.object({ time: z.string(), recipients: z.array(z.string()) }).strict(), may_edit: z.boolean(),
  changes: z.array(z.object({ id: z.string(), setting: z.string(), old_value: z.unknown(), new_value: z.unknown(), changed_by: z.string(), changed_at: Iso }).strict()) }).strict();

export async function getBriefing(req: Request, res: Response): Promise<void> {
  try {
    const [b, s] = await Promise.all([briefingFor(req.admin?.email ?? '', new Date()), readSchedule()]);
    sendValidated(res, Briefing, { briefing: b, schedule_time: s.time }, 'admissions_ops_briefing');
  } catch (err) { logFailure('admissions_ops_briefing_failed', err); res.status(500).json({ error: 'The briefing did not load.' }); }
}

export async function getSettings(req: Request, res: Response): Promise<void> {
  try {
    const [thresholds, schedule, changes] = await Promise.all([readThresholds(), readSchedule(), listSettingChanges()]);
    sendValidated(res, Settings, { thresholds, defaults: DEFAULT_THRESHOLDS, schedule, may_edit: mayEditTargets(req.admin, callerOf(req).actor), changes }, 'admissions_ops_alert_settings');
  } catch (err) { logFailure('admissions_ops_alert_settings_failed', err); res.status(500).json({ error: 'The settings did not load.' }); }
}

const editor = (req: Request, res: Response) => {
  const c = callerOf(req);
  if (!mayEditTargets(req.admin, c.actor)) { res.status(403).json({ error: 'Only an owner or admin edits alert thresholds and the briefing schedule.' }); return null; }
  return c;
};

export async function putThresholds(req: Request, res: Response): Promise<void> {
  const c = editor(req, res); if (!c) return;
  const b = ThresholdsInput.safeParse(req.body);
  if (!b.success) { res.status(400).json({ error: b.error.issues[0]?.message ?? 'Invalid thresholds.' }); return; }
  try { sendValidated(res, z.object({ thresholds: Thresholds }).strict(), { thresholds: await saveThresholds(b.data, c.onBehalfOf, req.admin?.sub) }, 'admissions_ops_thresholds_save'); }
  catch (err) { logFailure('admissions_ops_thresholds_save_failed', err); res.status(500).json({ error: 'The thresholds were not saved.' }); }
}

export async function putSchedule(req: Request, res: Response): Promise<void> {
  const c = editor(req, res); if (!c) return;
  const b = ScheduleInput.safeParse(req.body);
  if (!b.success) { res.status(400).json({ error: b.error.issues[0]?.message ?? 'Invalid schedule.' }); return; }
  try { sendValidated(res, z.object({ schedule: z.object({ time: z.string(), recipients: z.array(z.string()) }).strict() }).strict(), { schedule: await saveSchedule(b.data, c.onBehalfOf, req.admin?.sub) }, 'admissions_ops_schedule_save'); }
  catch (err) { logFailure('admissions_ops_schedule_save_failed', err); res.status(500).json({ error: 'The schedule was not saved.' }); }
}

const router = Router();
const gate = requireSection('admissions_ops');
router.get('/api/admin/admissions-ops/briefing', gate, getBriefing);
router.get('/api/admin/admissions-ops/settings/alerts', gate, getSettings);
router.put('/api/admin/admissions-ops/settings/thresholds', gate, putThresholds);
router.put('/api/admin/admissions-ops/settings/briefing', gate, putSchedule);

export default router;
