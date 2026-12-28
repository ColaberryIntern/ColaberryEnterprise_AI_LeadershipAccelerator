import type { Request, Response } from 'express';
import { z } from 'zod';
import { FLAGS } from '../config/featureFlags';
import { correlationIdFrom, logConnect } from '../services/synapseConnect/connectLog';
import { draftProgress, stepSchema, STEP_KEYS } from '../services/synapseConnect/intakeDraftSteps';
import { sequelizeDraftPortalStore, type DraftPortalStore, type PortalDraft } from '../services/synapseConnect/intakeDraftPortalStore';
import type { PromoteResult } from '../services/synapseConnect/intakeDraft';
import { draftCount, stagesFrom, STAGE_KEYS } from '../services/synapseConnect/connectStages';
import { sendValidated } from '../routes/campusRoutes';

/**
 * SC9.2 (R5_DESIGN_NOTE.md D5): the draft intake on the client site. Mounted after requireParticipant and
 * requireOrgManager (clientIntakeDraftRoutes.ts), so req.org is the org the signed-in person manages; the draft is
 * found by the caller's own enrollment and must belong to that org (else 403). Flag off: 404, like every Synapse
 * Connect route. client_portals.enabled is not read or touched (M5 Q2 A).
 *
 *   GET  /api/portal/org/intake-draft          200 { draft: null } | 200 { draft } | 403
 *   PUT  /api/portal/org/intake-draft          { step, answers }: 200 { draft } | 400 | 403 | 404 | 409 already sent
 *   POST /api/portal/org/intake-draft/promote  200 { intakeId } | 400 missing | 403 | 404 | 409 in progress | 502
 *
 * Failure: a store or promotion error is logged with its class and correlation id and answers a plain message; the
 * answers already saved stay. Promotion itself is SC9.1's promoteDraft (claim first, one intake, 3-try cap).
 */
export const DraftView = z.object({
  id: z.string(),
  answers: z.record(z.string(), z.unknown()),
  steps: z.array(z.object({ key: z.enum(STEP_KEYS), done: z.boolean() })),
  missing: z.array(z.string()),
  complete: z.boolean(),
  promoted: z.boolean(),
  stages: z.array(z.object({ key: z.enum(STAGE_KEYS), label: z.string(), done: z.boolean() }).strict()),
}).strict();
export const DraftResponse = z.object({ draft: DraftView.nullable() }).strict();
export const PromoteResponse = z.object({ intakeId: z.string() }).strict();
const PUT_BODY = z.object({ step: z.enum(STEP_KEYS), answers: z.record(z.string(), z.unknown()) }).strict();

export const SAVE_FAILED = 'That did not save. Try again.';
type Promote = (draftId: string, correlationId: string) => Promise<PromoteResult>;

const defaultPromote: Promote = async (draftId, correlationId) => {
  const [{ promoteDraft }, { defaultDraftDeps }] = await Promise.all([
    import('../services/synapseConnect/intakeDraft'), import('../services/synapseConnect/intakeDraftDeps')]);
  return promoteDraft(draftId, correlationId, defaultDraftDeps);
};

/** SC9.3: a draft exists only after the claim of a card signup, so "signed up" holds; the demo is read once it is sent. */
const view = (row: PortalDraft, demoStarted: boolean): z.infer<typeof DraftView> => ({
  id: row.id, answers: row.answers, ...draftProgress(row.answers), promoted: Boolean(row.promoted_intake_id),
  stages: stagesFrom({ openedCard: Boolean(row.source_session_id), signedUp: true, draft: row.promoted_intake_id ? null : draftCount(row.answers),
    intakeSent: Boolean(row.promoted_intake_id), demoStarted }),
});

export function makeIntakeDraftHandlers(opts: { enabled?: () => boolean; store?: DraftPortalStore; promote?: Promote } = {}) {
  const enabled = opts.enabled ?? (() => FLAGS.synapseConnect);
  const store = opts.store ?? sequelizeDraftPortalStore;
  const promote = opts.promote ?? defaultPromote;

  /** Shared start: flag, correlation id, the caller's draft and the org check. Answers and returns null when it has. */
  async function own(req: Request, res: Response, route: string): Promise<{ row: PortalDraft | null; correlationId: string } | null> {
    if (!enabled()) { res.status(404).json({ error: 'Not found' }); return null; }
    const correlationId = correlationIdFrom(req.header('x-correlation-id'));
    res.setHeader('X-Correlation-ID', correlationId);
    const row = await store.findByEnrollment(req.participant!.sub);
    if (row && row.org_id !== req.org!.id) {
      logConnect({ level: 'warn', event: 'synapse_connect_draft_refused', correlationId, outcome: 'failure', errorClass: 'DraftOtherOrg', context: { route, draft_id: row.id } });
      res.status(403).json({ error: 'This intake belongs to another company.' });
      return null;
    }
    return { row, correlationId };
  }

  const viewOf = async (row: PortalDraft) => view(row, row.promoted_intake_id ? await store.demoStarted(row.promoted_intake_id) : false);

  const fail = (res: Response, route: string, correlationId: string | undefined, err: unknown) => {
    logConnect({ level: 'error', event: 'synapse_connect_draft_route_failed', correlationId: correlationId || correlationIdFrom(undefined), outcome: 'failure',
      errorClass: (err as Error)?.name || 'UnknownError', context: { route, message: (err as Error)?.message?.slice(0, 200) } });
    if (!res.headersSent) res.status(500).json({ error: SAVE_FAILED });
  };

  const get = async (req: Request, res: Response): Promise<void> => {
    let cid: string | undefined;
    try {
      const o = await own(req, res, 'get'); if (!o) return; cid = o.correlationId;
      res.set('Cache-Control', 'no-store');
      sendValidated(res, DraftResponse, { draft: o.row ? await viewOf(o.row) : null }, 'synapse_connect_draft_read');
    } catch (err) { fail(res, 'get', cid, err); }
  };

  const put = async (req: Request, res: Response): Promise<void> => {
    let cid: string | undefined;
    try {
      const o = await own(req, res, 'put'); if (!o) return; cid = o.correlationId;
      const body = PUT_BODY.safeParse(req.body);
      const slice = body.success ? stepSchema(body.data.step).safeParse(body.data.answers) : null;
      if (!body.success || !slice?.success) {
        // Field names only (never values). A strict-object refusal names its extra keys in `keys`, with an empty path.
        const issues = (body.success ? slice!.error!.issues : body.error.issues)
          .flatMap((i) => ('keys' in i && Array.isArray(i.keys) ? i.keys.map(String) : [String(i.path[i.path.length - 1] ?? '')]));
        const fields = Array.from(new Set(issues.filter(Boolean)));
        logConnect({ level: 'info', event: 'synapse_connect_draft_save_invalid', correlationId: cid, outcome: 'failure', errorClass: 'ValidationError', context: { fields } });
        res.status(400).json({ error: 'Check your answers and try again.', fields });
        return;
      }
      if (!o.row) { res.status(404).json({ error: 'There is no intake to save to.' }); return; }
      if (o.row.promoted_intake_id || !(await store.saveSlice(o.row.id, slice.data))) {
        res.status(409).json({ error: 'Your intake is already sent.' });
        return;
      }
      const saved = await store.findByEnrollment(req.participant!.sub);
      logConnect({ level: 'info', event: 'synapse_connect_draft_saved', correlationId: cid, outcome: 'success', context: { draft_id: o.row.id, step: body.data.step } });
      sendValidated(res, DraftResponse, { draft: saved ? await viewOf(saved) : null }, 'synapse_connect_draft_saved');
    } catch (err) { fail(res, 'put', cid, err); }
  };

  const promoteRoute = async (req: Request, res: Response): Promise<void> => {
    let cid: string | undefined;
    try {
      const o = await own(req, res, 'promote'); if (!o) return; cid = o.correlationId;
      if (!o.row) { res.status(404).json({ error: 'There is no intake to send.' }); return; }
      const r = await promote(o.row.id, cid);
      if (r.outcome === 'promoted' || r.outcome === 'linked' || r.outcome === 'already_promoted') {
        sendValidated(res, PromoteResponse, { intakeId: r.intakeId }, 'synapse_connect_draft_promote');
        return;
      }
      if (r.outcome === 'incomplete') { res.status(400).json({ error: 'A few answers are still missing.', missing: r.missing }); return; }
      if (r.outcome === 'in_progress') { res.status(409).json({ error: 'Already sending. Wait a moment, then reload.' }); return; }
      if (r.outcome === 'not_found') { res.status(404).json({ error: 'There is no intake to send.' }); return; }
      if (r.outcome === 'capped') { res.status(502).json({ error: 'That did not save, and it will not retry. Email info@colaberry.com and we will finish it with you.' }); return; }
      res.status(502).json({ error: SAVE_FAILED });
    } catch (err) { fail(res, 'promote', cid, err); }
  };

  return { get, put, promote: promoteRoute };
}
