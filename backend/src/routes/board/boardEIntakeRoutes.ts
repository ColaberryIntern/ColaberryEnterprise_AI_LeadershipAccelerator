import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { fail, requireEIntakeViewer } from './boardRouteKit';
import { sendValidated } from '../campusRoutes';

/**
 * SYNAPSE E-Intake (EI1.2, Ali 2026-12-04): every Enterprise customer and everything we hold on them, for Ali only.
 *
 *   GET  /api/board/e-intake              the customers, newest first (no signed links; build state from stored columns;
 *                                         the Basecamp to-do list each intake already has, so the board can link it)
 *   GET  /api/board/e-intake/:id          one customer's whole file and its plain-text rendering (no signed links), and EI4a's
 *                                         basecamp: the list's latest comments and to-dos as text (intakeBcFeed; 120 s cache),
 *                                         and EI4b's progress flags (no update in 2 working days; Basecamp updates paused),
 *                                         which the list's rows carry too
 *   POST /api/board/e-intake/:id/links    fresh Command Center and demo links, made on this click, never logged or stored
 *   GET  /api/board/e-intake/:id/links    EI2: what the card's buttons point at (Basecamp list or project, the Enterprise
 *                                         record, whether a Command Center exists and why not). Read only; NO signed link
 *                                         is minted here (clientDemoView links:false): the POST above mints on the click.
 *   POST /api/board/e-intake/:id/brief-post  EI2 📤 Post Brief: an EMPTY body (strict); the server renders the Brief from
 *                                         the client file (intakeBriefPost.ts) and posts it once on the intake's Basecamp
 *                                         list. 409 NoTicket (no list), 502 BasecampIdentityMismatch (nothing posted),
 *                                         502 when Basecamp did not take it (claim released; pressing again retries).
 *
 *   POST /api/board/e-intake/:id/activity    EI4b: the customer's work tab reports a TRANSITION (strict body: kind, state
 *                                         for tab_state only, ask <= 200, at). Stored in intake_tab_activity with the ask
 *                                         scrubbed (no amounts, emails or links); a repeat in the same minute is one row.
 *                                         Posts nothing itself: IntakeProgressPoster does, every 15 minutes.
 *
 * Every route sits behind requireBoard (boardRoutes) and requireEIntakeViewer. 401 no token, 403 anyone but Ali,
 * 404 unknown or malformed id, 500 logged with its class and one safe sentence. brief-post writes one Basecamp comment
 * and one intake_bc_events row; activity writes at most one intake_tab_activity row.
 */
const router = Router();
const BASE = '/api/board/e-intake';

const ListRow = z.object({
  id: z.string(), company: z.string().nullable(), contact: z.string().nullable(), role: z.string().nullable(),
  stage: z.string(), buildState: z.string(), lastActivity: z.string().nullable(), createdAt: z.string().nullable(),
  // CC-20261201-4x3a (Ali 2026-12-04): the details go into the tab's prompt and the card links the intake's existing BC list.
  basecampUrl: z.string().url().nullable(), department: z.string().nullable(), peopleCount: z.number().nullable(), hoursPerYear: z.number().nullable(),
  // EI3 (CC-20261205-sch1): when the record last changed, so a customer's tab rewrites its file only when there is news.
  updatedAt: z.string().nullable(),
  // EI4b: "No update in 2 working days" (the last activity, else null) and "Basecamp updates paused" (intakeProgressFlags).
  noUpdateSince: z.string().nullable(), updatesPaused: z.boolean(),
}).strict();
const ListOut = z.object({ intakes: z.array(ListRow) }).strict();
// EI4a: "Latest from Basecamp" (intakeBcFeed): plain text only, never HTML or a URL.
const FeedItem = z.object({ kind: z.enum(['comment', 'open', 'completed']), id: z.string(), at: z.string(), who: z.string(), text: z.string() }).strict();
const BasecampFeed = z.object({ items: z.array(FeedItem), stale: z.literal(true).optional(), staleSince: z.string().optional(),
  unavailable: z.literal(true).optional(), noTicket: z.literal(true).optional() }).strict();
const Progress = z.object({ noUpdateSince: z.string().nullable(), updatesPaused: z.boolean() }).strict();
const FileOut = z.object({ file: z.record(z.string(), z.unknown()), text: z.string(), basecamp: BasecampFeed, progress: Progress }).strict();
const LinksOut = z.object({
  state: z.string(), message: z.string(), commandCenterUrl: z.string().nullable(), demoUrl: z.string().nullable(),
  productDemoUrl: z.string().nullable().optional(), linkExpiresAt: z.string().nullable(),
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
    const { intakeProgressFlags, NO_FLAGS } = await import('../../services/enterpriseIntake/intakeProgressFlags');
    const flags = await intakeProgressFlags(rows, new Date()); // never throws
    const intakes = rows.map((i) => {
      const dates = [i.createdAt, i.interviewed_at, i.researched_at, i.demo_started_at, i.meeting_start, i.options_email_sent_at,
        i.proposal_sent_at, i.signed_at, i.lost_at].map(isoOrNull).filter((x): x is string => Boolean(x)).sort();
      return {
        id: i.id, company: i.company ?? null, contact: i.full_name ?? null, role: i.role ?? null, stage: stageOf(i),
        buildState: buildStatusOf(i).state, lastActivity: dates.length ? dates[dates.length - 1] : null, createdAt: isoOrNull(i.createdAt),
        basecampUrl: basecampListUrl(i), department: i.department || null, peopleCount: numOrNull(i.people_count),
        hoursPerYear: i.hours_per_week === null || i.hours_per_week === undefined ? null : Math.round(Number(i.hours_per_week) * 52),
        updatedAt: isoOrNull(i.updatedAt), ...(flags.get(String(i.id)) ?? NO_FLAGS),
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
    const { intakeBcFeed } = await import('../../services/enterpriseIntake/intakeBcFeed');
    const list = i.bc_todolist_id && env.enterpriseIntakeBcProjectId ? { bucket: String(env.enterpriseIntakeBcProjectId), listId: String(i.bc_todolist_id) } : null;
    const { intakeProgressFlags, NO_FLAGS } = await import('../../services/enterpriseIntake/intakeProgressFlags');
    const [file, basecamp, flags] = await Promise.all([clientFileFor(i, env.frontendUrl), intakeBcFeed().feed(i.id, list), // neither throws
      intakeProgressFlags([i], new Date())]);
    res.set('Cache-Control', 'no-store');
    sendValidated(res, FileOut, { file: stripSignedLinksDeep(file) as unknown as Record<string, unknown>, text: renderClientFileText(file), basecamp,
      progress: flags.get(String(i.id)) ?? NO_FLAGS }, 'board_e_intake_file');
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

const IntakeLinksOut = z.object({
  ticket: z.object({ url: z.string().url(), label: z.enum(['Basecamp list', 'Basecamp project']) }).strict().nullable(),
  record: z.object({ url: z.string().url() }).strict(),
  commandCenter: z.object({ available: z.boolean(), reason: z.string().nullable() }).strict(),
}).strict();
const BriefPostIn = z.object({}).strict();
const BriefPostOut = z.object({ posted: z.boolean(), message: z.string() }).strict();

router.get(`${BASE}/:id/links`, requireEIntakeViewer, async (req: Request, res: Response) => {
  try {
    const i = await loadIntake(req, res);
    if (!i) return;
    const { basecampListUrl, basecampProjectUrl } = await import('../../services/enterpriseIntake/enterpriseClientDetail');
    const { clientDemoView } = await import('../../services/enterpriseIntake/enterpriseIntakeDemo');
    const { env } = await import('../../config/env');
    const list = basecampListUrl(i), project = basecampProjectUrl(i);
    const ticket = list ? { url: list, label: 'Basecamp list' as const } : project ? { url: project, label: 'Basecamp project' as const } : null;
    const v = await clientDemoView(i, new Date(), { links: false }); // the state only: nothing is minted here
    const available = v.state === 'ready';
    res.set('Cache-Control', 'no-store');
    sendValidated(res, IntakeLinksOut, {
      ticket,
      record: { url: `${(env.frontendUrl || 'https://enterprise.colaberry.ai').replace(/\/+$/, '')}/admin/enterprise-clients/${i.id}` },
      commandCenter: { available, reason: available ? null : v.message },
    }, 'board_e_intake_link_targets');
  } catch (err) { fail(res, err, 'board_e_intake_link_targets_failed'); }
});

router.post(`${BASE}/:id/brief-post`, requireEIntakeViewer, async (req: Request, res: Response) => {
  const body = BriefPostIn.safeParse(req.body ?? {});
  if (!body.success) { res.status(400).json({ error: 'Post Brief takes no content: the server writes the Brief.', error_class: 'ValidationError' }); return; }
  try {
    const i = await loadIntake(req, res);
    if (!i) return;
    const { intakeBasecampEnabled } = await import('../../services/enterpriseIntake/enterpriseIntakeBasecamp');
    if (!intakeBasecampEnabled() || !i.bc_todolist_id) {
      res.status(409).json({ error: 'This customer has no Basecamp list yet.', error_class: 'NoTicket' }); return;
    }
    const { clientFileFor } = await import('../../services/enterpriseIntake/enterpriseClientFile');
    const { postBrief, BriefPostFailed } = await import('../../services/enterpriseIntake/intakeBriefPost');
    const { intakeBcEvents } = await import('../../services/enterpriseIntake/intakeBcEvents');
    const { bcPost, bcGetAll } = await import('../../services/ops/basecampClient');
    const { lastBcIdentityCheck } = await import('../../services/ops/basecampToken');
    const { env } = await import('../../config/env');
    const path = `/buckets/${env.enterpriseIntakeBcProjectId}/recordings/${i.bc_todolist_id}/comments.json`;
    const events = intakeBcEvents();
    try {
      const out = await postBrief(i.id, await clientFileFor(i, env.frontendUrl), new Date(), {
        identity: () => lastBcIdentityCheck()?.outcome ?? null,
        claim: (id, key) => events.claim(id, key),
        release: (id, key) => events.release(id, key),
        post: async (html) => { await bcPost(path, { content: html }); },
        findMarker: async (marker) => (await bcGetAll<{ content?: string }>(path)).some((c) => String(c?.content ?? '').includes(marker)),
        log: (event, context, errorClass) => console.warn(JSON.stringify({ timestamp: new Date().toISOString(), level: 'warn', service: 'backend',
          event, outcome: 'failure', error_class: errorClass, context })),
      });
      if (!out.posted && out.reason === 'identity_mismatch') {
        res.status(502).json({ error: 'Basecamp is not signed in as Ali, so nothing was posted.', error_class: 'BasecampIdentityMismatch' }); return;
      }
      sendValidated(res, BriefPostOut, out.posted
        ? { posted: true, message: 'The Brief is on the customer\'s Basecamp list.' }
        : { posted: false, message: 'This Brief was just posted. Nothing has changed since.' }, 'board_e_intake_brief_post');
    } catch (err) {
      if (!(err instanceof BriefPostFailed)) throw err;
      res.status(502).json({ error: err.timedOut ? 'Basecamp did not answer in time. It may have posted: check the list before pressing again.'
        : 'Basecamp did not take the Brief. Nothing was posted; press again to retry.', error_class: err.errorClass });
    }
  } catch (err) { fail(res, err, 'board_e_intake_brief_post_failed'); }
});

// EI4b: a work tab's transition. 'at' is the client's clock, accepted for the record and never trusted: the server stamps
// the minute. The ask is scrubbed in intakeTabActivity.record before it is stored.
const ActivityIn = z.object({
  kind: z.enum(['tab_opened', 'brief_opened', 'tab_state']),
  state: z.enum(['working', 'needs', 'stopped']).optional(),
  ask: z.string().max(200).optional(),
  at: z.string().max(40).optional(),
}).strict().refine((b) => (b.kind === 'tab_state') === (b.state !== undefined), { message: 'state is given for tab_state only' });
const ActivityOut = z.object({ recorded: z.boolean() }).strict();

router.post(`${BASE}/:id/activity`, requireEIntakeViewer, async (req: Request, res: Response) => {
  const body = ActivityIn.safeParse(req.body ?? {});
  if (!body.success) { res.status(400).json({ error: 'That is not a work tab report.', error_class: 'ValidationError' }); return; }
  try {
    const i = await loadIntake(req, res);
    if (!i) return;
    const { intakeTabActivity } = await import('../../services/enterpriseIntake/intakeTabActivity');
    const b = body.data;
    const recorded = await intakeTabActivity().record(i.id, b.kind, b.state ?? '', b.kind === 'tab_state' ? b.ask ?? null : null);
    sendValidated(res, ActivityOut, { recorded }, 'board_e_intake_activity');
  } catch (err) { fail(res, err, 'board_e_intake_activity_failed'); }
});

export default router;
