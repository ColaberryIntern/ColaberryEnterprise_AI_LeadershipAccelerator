import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { fail, requireEIntakeViewer } from './boardRouteKit';
import { sendValidated } from '../campusRoutes';

/**
 * SYNAPSE E-Intake (EI1.2, Ali 2026-12-04): every Enterprise customer and everything we hold on them, for Ali only.
 *
 *   GET  /api/board/e-intake              the customers, newest first (no signed links; build state from stored columns;
 *                                         the Basecamp to-do list each intake already has, so the board can link it)
 *   GET  /api/board/e-intake/:id          one customer's whole file and its plain-text rendering (no signed links)
 *   POST /api/board/e-intake/:id/links    fresh Command Center and demo links, made on this click, never logged or stored
 *
 * Every route sits behind requireBoard (boardRoutes) and requireEIntakeViewer. 401 no token, 403 anyone but Ali,
 * 404 unknown or malformed id, 500 logged with its class and one safe sentence. Reads only: nothing here writes.
 */
const router = Router();
const BASE = '/api/board/e-intake';

const ListRow = z.object({
  id: z.string(), company: z.string().nullable(), contact: z.string().nullable(), role: z.string().nullable(),
  stage: z.string(), buildState: z.string(), lastActivity: z.string().nullable(), createdAt: z.string().nullable(),
  // CC-20261201-4x3a (Ali 2026-12-04): the details go into the tab's prompt and the card links the intake's existing BC list.
  basecampUrl: z.string().url().nullable(), department: z.string().nullable(), peopleCount: z.number().nullable(), hoursPerYear: z.number().nullable(),
}).strict();
const ListOut = z.object({ intakes: z.array(ListRow) }).strict();
const FileOut = z.object({ file: z.record(z.string(), z.unknown()), text: z.string() }).strict();
const LinksOut = z.object({
  state: z.string(), message: z.string(), commandCenterUrl: z.string().nullable(), demoUrl: z.string().nullable(), linkExpiresAt: z.string().nullable(),
}).strict();

const isoOrNull = (d: unknown): string | null => {
  if (!d) return null;
  const t = new Date(d as string | Date);
  return Number.isNaN(t.getTime()) ? null : t.toISOString();
};

const numOrNull = (n: unknown): number | null => (n === null || n === undefined || Number.isNaN(Number(n)) ? null : Number(n));

async function loadIntake(req: Request, res: Response) {
  const id = z.string().uuid().safeParse(req.params.id);
  if (!id.success) { res.status(404).json({ error: 'No such customer.' }); return null; }
  const EnterpriseIntake = (await import('../../models/EnterpriseIntake')).default;
  const i = await EnterpriseIntake.findByPk(id.data);
  if (!i) { res.status(404).json({ error: 'No such customer.' }); return null; }
  return i;
}

router.get(BASE, requireEIntakeViewer, async (_req: Request, res: Response) => {
  try {
    const EnterpriseIntake = (await import('../../models/EnterpriseIntake')).default;
    const { stageOf } = await import('../../services/enterpriseIntake/enterpriseIntakeSync');
    const { buildStatusOf } = await import('../../services/enterpriseIntake/enterpriseClientFile');
    const { basecampListUrl } = await import('../../services/enterpriseIntake/enterpriseClientDetail');
    const rows = await EnterpriseIntake.findAll({ order: [['created_at', 'DESC']], limit: 500 });
    const intakes = rows.map((i) => {
      const dates = [i.createdAt, i.interviewed_at, i.researched_at, i.demo_started_at, i.meeting_start, i.options_email_sent_at,
        i.proposal_sent_at, i.signed_at, i.lost_at].map(isoOrNull).filter((x): x is string => Boolean(x)).sort();
      return {
        id: i.id, company: i.company ?? null, contact: i.full_name ?? null, role: i.role ?? null, stage: stageOf(i),
        buildState: buildStatusOf(i).state, lastActivity: dates.length ? dates[dates.length - 1] : null, createdAt: isoOrNull(i.createdAt),
        basecampUrl: basecampListUrl(i), department: i.department || null, peopleCount: numOrNull(i.people_count),
        hoursPerYear: i.hours_per_week === null || i.hours_per_week === undefined ? null : Math.round(Number(i.hours_per_week) * 52),
      };
    });
    res.set('Cache-Control', 'no-store');
    sendValidated(res, ListOut, { intakes }, 'board_e_intake_list');
  } catch (err) { fail(res, err, 'board_e_intake_list_failed'); }
});

router.get(`${BASE}/:id`, requireEIntakeViewer, async (req: Request, res: Response) => {
  try {
    const i = await loadIntake(req, res);
    if (!i) return;
    const { clientFileFor } = await import('../../services/enterpriseIntake/enterpriseClientFile');
    const { renderClientFileText, stripSignedLinksDeep } = await import('../../services/enterpriseIntake/enterpriseClientFileText');
    const { env } = await import('../../config/env');
    const file = await clientFileFor(i, env.frontendUrl);
    res.set('Cache-Control', 'no-store');
    sendValidated(res, FileOut, { file: stripSignedLinksDeep(file) as unknown as Record<string, unknown>, text: renderClientFileText(file) }, 'board_e_intake_file');
  } catch (err) { fail(res, err, 'board_e_intake_file_failed'); }
});

router.post(`${BASE}/:id/links`, requireEIntakeViewer, async (req: Request, res: Response) => {
  try {
    const i = await loadIntake(req, res);
    if (!i) return;
    const { clientDemoView } = await import('../../services/enterpriseIntake/enterpriseIntakeDemo');
    // Signed 12-hour links: minted on this click, returned once, never logged, never stored, never cached.
    const v = await clientDemoView(i);
    res.set('Cache-Control', 'no-store');
    sendValidated(res, LinksOut, v, 'board_e_intake_links');
  } catch (err) { fail(res, err, 'board_e_intake_links_failed'); }
});

export default router;
