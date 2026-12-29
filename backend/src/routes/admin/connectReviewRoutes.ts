import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { requireAdmin, requireSection } from '../../middlewares/authMiddleware';
import { requireConnectOperator } from '../../services/synapseConnect/connectAccess';
import { correlationIdOf, logConnect, withCorrelationId } from '../../services/synapseConnect/connectLog';
import { planApprove, planEdit, reviewView, type StoredCard, type StoredReview } from '../../services/synapseConnect/reviewCard';
import { sequelizeReviewStore, type ReviewStore } from '../../services/synapseConnect/reviewStore';
import { planSend, sendApprovedFollowUp, type SendFn } from '../../services/synapseConnect/followUpSender';
import { sendValidated } from '../campusRoutes';

/**
 * SC6.3 + SC6.4: the review screen's API. Only approve-send sends, and only the approved revision (followUpSender.ts).
 *
 * GET   /api/admin/connect/contacts/:id/card               the review: research with labels, fit, the recipient card, the draft and its problems
 * PATCH /api/admin/connect/contacts/:id/card               save an edited draft seen at `revision` (also "Save for later"); changed text bumps the revision
 * POST  /api/admin/connect/contacts/:id/card/approve       approve the revision on screen without sending, refused while the draft has problems
 * POST  /api/admin/connect/contacts/:id/card/approve-send  approve the revision on screen and send it now, once (the kit's route name).
 *                                                          A send that does not go out answers 200 with outcome send_failed and
 *                                                          review.send_error; the same call is the retry.
 *
 * 404 unknown contact; 409 with an error_class for: NotPrepared (no card yet), NotReady, Stale (the screen is behind),
 * Expired, Sent, Sending (another tap is sending it), Interrupted (an edit while an interrupted send is unsettled), NoEmail,
 * DraftProblems, RecipientChanged (the contact's email is not the To address on screen: it was edited after the screen loaded). A send claim older than SEND_STALE_MINUTES shows as send_error Interrupted, and approve-send takes it over. Same guards as the rest of /api/admin/connect.
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const idParam = z.object({ id: z.string().regex(UUID) }).strict();
export const EditBody = z.object({ revision: z.number().int().min(1), subject: z.string().trim().min(1).max(200), body: z.string().min(1).max(5000) }).strict();
/** The revision and the To address on Ali's screen: an approval covers exactly the email he saw, to the address he saw. */
export const ApproveBody = z.object({ revision: z.number().int().min(1), email: z.string().trim().toLowerCase().max(320).nullable() }).strict();
const StatementView = z.object({ text: z.string(), origin: z.enum(['told', 'card', 'website', 'assumption']), label: z.string(), page: z.string().nullable() }).strict();
const ReviewSchema = z.object({
  contact: z.object({ id: z.string(), name: z.string().nullable(), first_name: z.string().nullable(), company: z.string().nullable(), email: z.string().nullable(), status: z.string() }).strict(),
  statements: z.array(StatementView), website: z.string().nullable(), research_reason: z.string().nullable(),
  fit: z.array(z.object({ offering: z.string(), label: z.string(), rating: z.enum(['high', 'possible', 'low']), why: z.string() }).strict()),
  includes: z.array(z.string()),
  card: z.object({ firstName: z.string().nullable(), greeting: z.string(), intro: z.string(), company: z.string().nullable(), metAt: z.string().nullable(), industryName: z.string().nullable(),
    opportunities: z.array(z.object({ key: z.string(), title: z.string(), blurb: z.string(), tag: z.string() }).strict()),
    moreWays: z.array(z.object({ offering: z.string(), label: z.string(), reason: z.string().nullable() }).strict()), preparedBy: z.string() }).strict(),
  draft: z.object({ subject: z.string(), body: z.string() }).strict(), link: z.string(),
  revision: z.number().int(), approved: z.boolean(), expires_at: z.string(), expired: z.boolean(), problems: z.array(z.string()),
  sent_at: z.string().nullable(), sending: z.boolean(), send_error: z.string().nullable(),
}).strict();
const ReviewResponse = z.object({ review: ReviewSchema, outcome: z.enum(['saved', 'unchanged', 'approved', 'already', 'sent', 'send_failed']).optional() }).strict();
const BASE = '/api/admin/connect/contacts';

export interface ReviewRouteOptions { baseUrl: string; now: () => Date; /** Tests inject a fake; production uses sendFirstContactAsAli. */ send?: SendFn }
export const defaultReviewOptions = (env: NodeJS.ProcessEnv = process.env): ReviewRouteOptions =>
  ({ baseUrl: (env.PUBLIC_APP_URL || 'https://enterprise.colaberry.ai').replace(/\/+$/, ''), now: () => new Date() });

const REFUSALS: Record<string, string> = {
  NotPrepared: 'Prepare this contact first.', NotReady: 'This contact is not ready for review.', Stale: 'This draft changed on another screen. Reload it.',
  Expired: 'This card has expired. Prepare it again.', Sent: 'This follow-up was already sent.', DraftProblems: 'Fix the draft before approving.',
  Sending: 'This follow-up is being sent now.', NoEmail: 'This contact has no email address to send to.',
  Interrupted: 'An earlier send was interrupted. Try sending again before you edit; it will not send twice.',
};
function refuse(res: Response, errorClass: keyof typeof REFUSALS, extra: Record<string, unknown> = {}): void {
  res.status(409).json({ error: REFUSALS[errorClass], error_class: errorClass, ...extra });
}
function fail(res: Response, event: string, err: unknown): void {
  logConnect({ level: 'error', event, correlationId: correlationIdOf(res), outcome: 'failure', errorClass: (err as Error)?.name || 'UnknownError',
    context: { message: (err as Error)?.message?.slice(0, 200) } });
  res.status(500).json({ error: 'Something went wrong. Try again.' });
}
const withCard = (r: StoredReview | null): (StoredReview & { card: StoredCard }) | null => (r && r.card ? (r as StoredReview & { card: StoredCard }) : null);

export function createConnectReviewRouter(store: ReviewStore = sequelizeReviewStore, opts: ReviewRouteOptions = defaultReviewOptions()): Router {
  const router = Router();
  const guard = [withCorrelationId, requireAdmin, requireSection('synapse_connect'), requireConnectOperator];

  /** Loads the contact and its card, answering 404 / 409 NotPrepared itself; null means a response was sent. */
  const loadOr = async (req: Request, res: Response) => {
    const p = idParam.safeParse(req.params);
    if (!p.success) { res.status(404).json({ error: 'No such contact.', error_class: 'NotFound' }); return null; }
    const r = await store.load(p.data.id);
    if (!r) { res.status(404).json({ error: 'No such contact.', error_class: 'NotFound' }); return null; }
    const rc = withCard(r);
    if (!rc) { refuse(res, 'NotPrepared'); return null; }
    return rc;
  };
  const reply = async (res: Response, id: string, event: string, outcome?: 'saved' | 'unchanged' | 'approved' | 'already' | 'sent' | 'send_failed') => {
    const rc = withCard(await store.load(id));
    if (!rc) { refuse(res, 'NotPrepared'); return; }
    sendValidated(res, ReviewResponse, { review: reviewView(rc, opts.baseUrl, opts.now()), ...(outcome ? { outcome } : {}) }, event);
  };

  router.get(`${BASE}/:id/card`, ...guard, async (req: Request, res: Response) => {
    try {
      const rc = await loadOr(req, res);
      if (!rc) return;
      sendValidated(res, ReviewResponse, { review: reviewView(rc, opts.baseUrl, opts.now()) }, 'synapse_connect_review');
    } catch (err) { fail(res, 'synapse_connect_review_failed', err); }
  });

  router.patch(`${BASE}/:id/card`, ...guard, async (req: Request, res: Response) => {
    const b = EditBody.safeParse(req.body);
    if (!b.success) { res.status(400).json({ error: 'A subject (up to 200 characters) and a body (up to 5000) are required.', error_class: 'ValidationError' }); return; }
    try {
      const rc = await loadOr(req, res);
      if (!rc) return;
      if (rc.status !== 'ready' && !rc.card.sent_at) { refuse(res, 'NotReady'); return; }
      const plan = planEdit(rc.card, b.data.revision, { subject: b.data.subject, body: b.data.body }, opts.baseUrl, opts.now());
      if (plan.kind === 'stale') { refuse(res, 'Stale'); return; }
      if (plan.kind === 'expired') { refuse(res, 'Expired'); return; }
      if (plan.kind === 'sent') { refuse(res, 'Sent'); return; }
      if (plan.kind === 'sending') { refuse(res, 'Sending'); return; }
      if (plan.kind === 'interrupted') { refuse(res, 'Interrupted'); return; }
      if (plan.kind === 'changed') {
        const ok = await store.saveDraft(rc.id, b.data.revision, { subject: b.data.subject, body: b.data.body, revision: plan.state.revision, content_hash: plan.state.contentHash });
        if (!ok) { refuse(res, 'Stale'); return; }
      }
      logConnect({ level: 'info', event: 'synapse_connect_draft_saved', correlationId: correlationIdOf(res), outcome: plan.problems.length ? 'partial' : 'success',
        context: { contact_id: rc.id, changed: plan.kind === 'changed', revision: plan.state.revision, problems: plan.problems.length } });
      await reply(res, rc.id, 'synapse_connect_draft_save', plan.kind === 'changed' ? 'saved' : 'unchanged');
    } catch (err) { fail(res, 'synapse_connect_draft_save_failed', err); }
  });

  router.post(`${BASE}/:id/card/approve`, ...guard, async (req: Request, res: Response) => {
    const b = ApproveBody.safeParse(req.body);
    if (!b.success) { res.status(400).json({ error: 'The revision and the To address on screen are required.', error_class: 'ValidationError' }); return; }
    try {
      const rc = await loadOr(req, res);
      if (!rc) return;
      const plan = planApprove(rc, b.data.revision, opts.baseUrl, opts.now());
      if (plan.kind === 'problems') { refuse(res, 'DraftProblems', { problems: plan.problems }); return; }
      if (plan.kind === 'stale') { refuse(res, 'Stale'); return; }
      if (plan.kind === 'expired') { refuse(res, 'Expired'); return; }
      if (plan.kind === 'sent') { refuse(res, 'Sent'); return; }
      if (plan.kind === 'sending') { refuse(res, 'Sending'); return; }
      if (plan.kind === 'not_ready') { refuse(res, 'NotReady'); return; }
      if ((rc.email ?? null) !== b.data.email) { refuse(res, 'RecipientChanged'); return; }
      if (plan.kind === 'ok' && !(await store.approve(rc.id, b.data.revision, req.admin?.sub ?? null, b.data.email))) { refuse(res, 'Stale'); return; }
      logConnect({ level: 'info', event: 'synapse_connect_draft_approved', correlationId: correlationIdOf(res), outcome: 'success',
        context: { contact_id: rc.id, revision: b.data.revision, already: plan.kind === 'already' } });
      await reply(res, rc.id, 'synapse_connect_draft_approve', plan.kind === 'ok' ? 'approved' : 'already');
    } catch (err) { fail(res, 'synapse_connect_draft_approve_failed', err); }
  });

  router.post(`${BASE}/:id/card/approve-send`, ...guard, async (req: Request, res: Response) => {
    const b = ApproveBody.safeParse(req.body);
    if (!b.success) { res.status(400).json({ error: 'The revision and the To address on screen are required.', error_class: 'ValidationError' }); return; }
    try {
      const rc = await loadOr(req, res);
      if (!rc) return;
      const plan = planSend(rc, b.data.revision, opts.baseUrl, opts.now());
      if (plan.kind === 'problems') { refuse(res, 'DraftProblems', { problems: plan.problems }); return; }
      if (plan.kind === 'stale') { refuse(res, 'Stale'); return; }
      if (plan.kind === 'expired') { refuse(res, 'Expired'); return; }
      if (plan.kind === 'sent') { refuse(res, 'Sent'); return; }
      if (plan.kind === 'sending') { refuse(res, 'Sending'); return; }
      if (plan.kind === 'not_ready') { refuse(res, 'NotReady'); return; }
      if (plan.kind === 'no_email') { refuse(res, 'NoEmail'); return; }
      if ((rc.email ?? null) !== b.data.email) { refuse(res, 'RecipientChanged'); return; }
      if (plan.kind === 'ok' && !(await store.approve(rc.id, b.data.revision, req.admin?.sub ?? null, b.data.email))) { refuse(res, 'Stale'); return; }
      const started = Date.now();
      const result = await sendApprovedFollowUp(rc, b.data.revision, { store, send: opts.send, baseUrl: opts.baseUrl, correlationId: correlationIdOf(res) });
      if (result.kind === 'busy') { refuse(res, 'Sending'); return; }
      logConnect({ level: result.kind === 'sent' ? 'info' : 'warn', event: 'synapse_connect_followup_send', correlationId: correlationIdOf(res),
        outcome: result.kind === 'sent' ? 'success' : 'failure', errorClass: result.kind === 'failed' ? result.errorClass : undefined, durationMs: Date.now() - started,
        context: { contact_id: rc.id, revision: b.data.revision } });
      await reply(res, rc.id, 'synapse_connect_followup_send', result.kind === 'sent' ? 'sent' : 'send_failed');
    } catch (err) { fail(res, 'synapse_connect_followup_send_failed', err); }
  });

  return router;
}
